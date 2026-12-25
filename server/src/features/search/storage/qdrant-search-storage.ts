import { Effect } from "effect";
import {
  record,
  validateId,
  validatePoints,
  validateUserIds,
  validateVector,
} from "../utils/qdrant-search-helpers";
import { resolveQdrantMemoryModeProfile } from "../utils/qdrant-memory-mode";
import {
  buildSearchQueryRequest,
  parseSearchHit,
} from "../utils/qdrant-search-queries";
import {
  QDRANT_DENSE_VECTOR,
  QDRANT_LEXICAL_VECTOR,
} from "../utils/qdrant-search-types";
import { attemptSync } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { QdrantHttpError } from "../../core/utils/qdrant-http-error";
import * as collections from "./qdrant-collection-storage";
import {
  allowsPrivateHttp,
  requestQdrant,
  requestQdrantEffect,
  type QdrantConnection,
} from "./qdrant-request-storage";
import type {
  QdrantPayload,
  QdrantPoint,
  QdrantDenseVectorUpdate,
  QdrantFilter,
  QdrantSearchQuery,
  QdrantSearchHit,
  QdrantChunkScore,
  QdrantGroupedSearchQuery,
  QdrantSearchGroup,
} from "../types";

/** The arguments of a storage function after its connection or collection. */
type Args<T> = T extends (first: never, ...args: infer Rest) => unknown
  ? Rest
  : never;

export interface QdrantSearchStorageConfig {
  endpoint: string;
  apiKey: string;
  collection: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const submitWrite = (
  write: () => Promise<void>,
): Effect.Effect<void, unknown> =>
  Effect.tryPromise({ try: write, catch: (error) => error });

function readSeedPointId(scrolled: unknown): string | undefined {
  const seed = record(scrolled, "warm-up scroll");
  if (!Array.isArray(seed.points))
    throw new Error("Invalid Qdrant warm-up points");
  if (!seed.points.length) return undefined;
  const { id } = record(seed.points[0], "warm-up point");
  if (typeof id !== "string")
    throw new Error("Invalid Qdrant warm-up point ID");
  validateId(id);
  return id;
}

/** Persistence only. The synchronization queue owns per-content serialization and revisions. */
export class QdrantSearchStorage {
  private readonly connection: QdrantConnection;
  private readonly collectionPath: string;
  private readonly collection: collections.QdrantCollectionDeps;

  constructor(private readonly deps: QdrantSearchStorageConfig) {
    const url = new URL(deps.endpoint);
    if (
      url.protocol !== "https:" &&
      !(url.protocol === "http:" && allowsPrivateHttp(url.hostname))
    ) {
      throw new Error("Qdrant requires HTTPS except for private network hosts");
    }
    if (url.username || url.password || url.search || url.hash) {
      throw new Error(
        "Qdrant endpoint must not contain credentials, query parameters, or a fragment",
      );
    }
    if (!deps.apiKey.trim() || !/^[a-zA-Z0-9_-]+$/.test(deps.collection)) {
      throw new Error(
        "Qdrant requires an API key and a valid versioned collection name",
      );
    }
    const timeoutMs = deps.timeoutMs ?? 30_000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      throw new Error("Qdrant timeout must be a positive integer");
    }
    this.connection = {
      endpoint: url.toString().replace(/\/$/, ""),
      apiKey: deps.apiKey,
      timeoutMs,
      fetchFn: deps.fetch ?? fetch,
    };
    this.collectionPath = `/collections/${encodeURIComponent(deps.collection)}`;
    this.collection = {
      collectionPath: this.collectionPath,
      request: (...args) => this.request(...args),
      requestEffect: (...args) => requestQdrantEffect(this.connection, ...args),
    };
  }

  getSyncTarget(): string {
    return `${this.connection.endpoint}${this.collectionPath}`;
  }

  ensureCollection() {
    return runBoundaryEffect(
      collections.ensureCollectionEffect(this.collection),
    );
  }

  async upsertPoints(
    points: QdrantPoint[],
    updateMode: "upsert" | "insert_only" = "upsert",
  ): Promise<void> {
    if (points.length === 0) return;
    validatePoints(points);
    // Full upserts overwrite the entire point, including removing a previously present dense vector.
    await this.write("PUT", "/points", {
      update_mode: updateMode,
      points: points.map((point) => ({
        id: point.id,
        vector: {
          ...(point.dense != null
            ? { [QDRANT_DENSE_VECTOR]: point.dense }
            : {}),
          [QDRANT_LEXICAL_VECTOR]: {
            text: point.text,
            model: "qdrant/bm25",
          },
        },
        // Allowlist at the final persistence boundary, including when
        // an older source RPC still returns relational metadata.
        payload: {
          content_id: point.payload.content_id,
          revision: point.payload.revision,
          ...(point.payload.chunk_type == null
            ? {}
            : { chunk_type: point.payload.chunk_type }),
          ...(point.payload.user_ids == null
            ? {}
            : {
                user_ids: validateUserIds(point.payload.user_ids),
              }),
        },
      })),
    });
  }

  /** Runs its writes in order. A repeated call repeats them safely. */
  syncPoints(points: QdrantPoint[]): Promise<void> {
    return runBoundaryEffect(this.syncPointsEffect(points));
  }

  private readonly syncPointsEffect = Effect.fnUntraced(function* (
    this: QdrantSearchStorage,
    points: QdrantPoint[],
  ): Effect.fn.Return<void, unknown> {
    if (points.length === 0) return;
    // Atomic insert-only avoids erasing a dense vector written concurrently
    // between a point-existence read and a full upsert.
    yield* submitWrite(() => this.upsertPoints(points, "insert_only"));
    const payloadGroups = new Map<string, QdrantPoint[]>();
    for (const point of points) {
      const key = JSON.stringify(point.payload);
      payloadGroups.set(key, [...(payloadGroups.get(key) ?? []), point]);
    }
    for (const groupedPoints of payloadGroups.values()) {
      const payload = groupedPoints[0].payload;
      // Publish the revision before updating vectors. Older writers then
      // fail the revision filter rather than overwriting newer text.
      yield* submitWrite(() =>
        this.setPayload(
          {
            must: [
              { has_id: groupedPoints.map((point) => point.id) },
              { key: "revision", range: { lte: payload.revision } },
            ],
          },
          payload,
        ),
      );
      yield* submitWrite(() =>
        this.write("PUT", "/points/vectors", {
          update_filter: {
            must: [{ key: "revision", match: { value: payload.revision } }],
          },
          points: groupedPoints.map((point) => ({
            id: point.id,
            vector: {
              ...(point.dense != null
                ? { [QDRANT_DENSE_VECTOR]: point.dense }
                : {}),
              [QDRANT_LEXICAL_VECTOR]: {
                text: point.text,
                model: "qdrant/bm25",
              },
            },
          })),
        }),
      );
    }
  });

  /**
   * Gives the IDs that have no point. A concurrent sync can delete a point
   * while its text is embedded, and Qdrant then refuses the whole request.
   */
  readonly updateDenseVectors = Effect.fnUntraced(function* (
    this: QdrantSearchStorage,
    updates: QdrantDenseVectorUpdate[],
  ): Effect.fn.Return<string[], unknown> {
    if (updates.length === 0) return [];
    yield* attemptSync(() => {
      for (const update of updates) {
        validateId(update.id);
        validateVector(update.dense);
      }
    });
    const refused = yield* this.writeDenseVectors(updates).pipe(
      Effect.as(undefined),
      Effect.catchIf(
        (error): error is QdrantHttpError =>
          error instanceof QdrantHttpError && error.status === 404,
        (error) => Effect.succeed(error),
      ),
    );
    if (!refused) return [];
    const existing = yield* this.readExistingPointIds(
      updates.map(({ id }) => id),
    );
    const missing = updates.filter(({ id }) => !existing.has(id));
    if (missing.length === 0) return yield* Effect.fail(refused);
    if (missing.length < updates.length)
      yield* this.writeDenseVectors(
        updates.filter(({ id }) => existing.has(id)),
      );
    return missing.map(({ id }) => id);
  });

  private writeDenseVectors(
    updates: QdrantDenseVectorUpdate[],
  ): Effect.Effect<void, unknown> {
    return submitWrite(() =>
      this.write("PUT", "/points/vectors", {
        points: updates.map((update) => ({
          id: update.id,
          vector: { [QDRANT_DENSE_VECTOR]: update.dense },
        })),
      }),
    );
  }

  private readExistingPointIds(
    ids: string[],
  ): Effect.Effect<Set<string>, unknown> {
    return requestQdrantEffect(
      this.connection,
      "POST",
      `${this.collectionPath}/points`,
      { ids, with_payload: false, with_vector: false },
    ).pipe(
      Effect.flatMap((result) =>
        attemptSync(() => {
          if (!Array.isArray(result))
            throw new Error("Invalid Qdrant point retrieval response");
          return new Set(
            result.map((value) => {
              const { id } = record(value, "retrieved point");
              if (typeof id !== "string")
                throw new Error("Invalid Qdrant retrieved point ID");
              return id;
            }),
          );
        }),
      ),
    );
  }

  /** Keeps the point, so the search still finds it by its words. */
  deleteDenseVector(id: string): Effect.Effect<void, unknown> {
    return submitWrite(async () => {
      validateId(id);
      // A filter also accepts an ID that has no point.
      await this.write("POST", "/points/vectors/delete", {
        filter: { must: [{ has_id: [id] }] },
        vector: [QDRANT_DENSE_VECTOR],
      });
    });
  }

  async deleteContentPoints(
    contentId: string,
    keepPointIds: string[] = [],
    maxRevision?: number,
  ): Promise<void> {
    validateId(contentId);
    keepPointIds.forEach(validateId);
    await this.write("POST", "/points/delete", {
      filter: {
        must: [
          { key: "content_id", match: { value: contentId } },
          ...(maxRevision === undefined
            ? []
            : [{ key: "revision", range: { lte: maxRevision } }]),
        ],
        ...(keepPointIds.length
          ? { must_not: [{ has_id: keepPointIds }] }
          : {}),
      },
    });
  }

  async deletePoints(ids: string[]): Promise<void> {
    if (!ids.length) return;
    ids.forEach(validateId);
    await this.write("POST", "/points/delete", { points: ids });
  }

  async setPayload(
    filter: QdrantFilter,
    payload: Partial<QdrantPayload>,
  ): Promise<void> {
    if (
      Object.keys(payload).some(
        (key) =>
          !["content_id", "revision", "chunk_type", "user_ids"].includes(key),
      )
    ) {
      throw new Error("Qdrant payload must not contain relational metadata");
    }
    const normalizedPayload: Partial<QdrantPayload> = { ...payload };
    if (payload.content_id !== undefined) {
      validateId(payload.content_id);
    }
    if (
      payload.revision !== undefined &&
      (!Number.isSafeInteger(payload.revision) || payload.revision < 0)
    ) {
      throw new Error(
        "Qdrant point revision must be a nonnegative safe integer",
      );
    }
    if (
      payload.chunk_type !== undefined &&
      typeof payload.chunk_type !== "string"
    ) {
      throw new Error("Invalid Qdrant chunk type");
    }
    if (payload.user_ids !== undefined) {
      normalizedPayload.user_ids = validateUserIds(payload.user_ids);
    }
    await this.write("POST", "/points/payload", {
      filter,
      payload: normalizedPayload,
    });
  }

  /**
   * Updates payload fields for all points of one content entity without
   * touching or re-uploading dense or sparse vectors.
   */
  async setPayloadByContentId(
    contentId: string,
    payload: { user_ids: string[]; revision?: number },
    options?: { maxRevision?: number },
  ): Promise<void> {
    validateId(contentId);
    if (
      options?.maxRevision !== undefined &&
      (!Number.isSafeInteger(options.maxRevision) || options.maxRevision < 0)
    ) {
      throw new Error("Qdrant max revision must be a nonnegative safe integer");
    }
    const normalizedUserIds = validateUserIds(payload.user_ids);
    await this.setPayload(
      {
        must: [
          { key: "content_id", match: { value: contentId } },
          ...(options?.maxRevision === undefined
            ? []
            : [
                {
                  key: "revision",
                  range: { lte: options.maxRevision },
                },
              ]),
        ],
      },
      {
        user_ids: normalizedUserIds,
        ...(payload.revision === undefined
          ? {}
          : { revision: payload.revision }),
      },
    );
  }

  async queryBatch(
    queries: QdrantSearchQuery[],
    options?: { signal?: AbortSignal },
  ): Promise<QdrantSearchHit[][]> {
    if (!queries.length) return [];
    const searches = queries.map((query) => buildSearchQueryRequest(query));
    const results = await this.request(
      "POST",
      `${this.collectionPath}/points/query/batch`,
      { searches },
      false,
      options,
    );
    if (!Array.isArray(results) || results.length !== queries.length)
      throw new Error("Invalid Qdrant query batch response");
    return results.map((result) => {
      const { points } = record(result, "query result");
      if (!Array.isArray(points))
        throw new Error("Invalid Qdrant query points");
      return points.map((value) => parseSearchHit(value));
    });
  }

  /**
   * Chunk ids and scores only. Reading point payloads is what makes Qdrant
   * reach the disk when its memory-mapped payload pages went cold.
   */
  async queryChunkScores(
    query: QdrantSearchQuery,
    options?: { signal?: AbortSignal },
  ): Promise<QdrantChunkScore[]> {
    const result = record(
      await this.request(
        "POST",
        `${this.collectionPath}/points/query`,
        { ...buildSearchQueryRequest(query), with_payload: false },
        false,
        options,
      ),
      "query result",
    );
    if (!Array.isArray(result.points))
      throw new Error("Invalid Qdrant query points");
    return result.points.map((value): QdrantChunkScore => {
      const point = record(value, "query point");
      if (
        typeof point.id !== "string" ||
        typeof point.score !== "number" ||
        !Number.isFinite(point.score)
      )
        throw new Error("Invalid Qdrant query point fields");
      validateId(point.id);
      return { id: point.id, score: point.score };
    });
  }

  async queryGroups(
    query: QdrantGroupedSearchQuery,
    options?: { signal?: AbortSignal },
  ): Promise<QdrantSearchGroup[]> {
    if (query.groupBy !== "content_id")
      throw new Error("Unsupported Qdrant group_by field");
    if (!Number.isSafeInteger(query.groupSize) || query.groupSize <= 0)
      throw new Error("Qdrant group size must be positive");
    const result = record(
      await this.request(
        "POST",
        `${this.collectionPath}/points/query/groups`,
        {
          ...buildSearchQueryRequest(query),
          group_by: query.groupBy,
          group_size: query.groupSize,
        },
        false,
        options,
      ),
      "query groups result",
    );
    if (!Array.isArray(result.groups))
      throw new Error("Invalid Qdrant query groups response");
    return result.groups.map((value): QdrantSearchGroup => {
      const group = record(value, "query group");
      if (typeof group.id !== "string" || !Array.isArray(group.hits))
        throw new Error("Invalid Qdrant query group fields");
      validateId(group.id);
      return {
        id: group.id,
        hits: group.hits.map((hit) => parseSearchHit(hit)),
      };
    });
  }

  async queryGroupsBatch(
    queries: QdrantGroupedSearchQuery[],
    options?: { signal?: AbortSignal },
  ): Promise<QdrantSearchGroup[][]> {
    if (!queries.length) return [];
    return Promise.all(
      queries.map((query) => this.queryGroups(query, options)),
    );
  }

  getCollectionInfo() {
    return collections.getCollectionInfo(this.collection);
  }

  async getMemoryMetrics(): Promise<Record<string, number>> {
    const response = await this.getMetrics();
    if (typeof response !== "string")
      throw new Error("Invalid Qdrant metrics response");
    const metrics: Record<string, number> = {};
    for (const line of response.split("\n")) {
      const match =
        /^(memory_(?:active|allocated|resident)_bytes)\s+([\d.eE+-]+)$/.exec(
          line,
        );
      if (match && Number.isFinite(Number(match[2])))
        metrics[match[1]] = Number(match[2]);
    }
    return metrics;
  }

  async getMetrics(): Promise<string> {
    const metrics = await this.request("GET", "/metrics", undefined, true);
    if (typeof metrics !== "string")
      throw new Error("Invalid Qdrant metrics response");
    return metrics;
  }

  async countPoints(filter?: QdrantFilter): Promise<number> {
    const result = record(
      await this.request("POST", `${this.collectionPath}/points/count`, {
        exact: true,
        ...(filter ? { filter } : {}),
      }),
      "count",
    );
    if (
      typeof result.count !== "number" ||
      !Number.isSafeInteger(result.count) ||
      result.count < 0
    )
      throw new Error("Invalid Qdrant point count");
    return result.count;
  }

  createSnapshot() {
    return collections.createSnapshot(this.collection);
  }

  listSnapshots() {
    return collections.listSnapshots(this.collection);
  }

  deleteSnapshot(...args: Args<typeof collections.deleteSnapshot>) {
    return collections.deleteSnapshot(this.collection, ...args);
  }

  readonly warmLibraryIndex = Effect.fnUntraced(function* (
    this: QdrantSearchStorage,
    filter: QdrantFilter,
  ): Effect.fn.Return<void, unknown> {
    if (resolveQdrantMemoryModeProfile().mode !== "tenant") return;

    // Use an existing point as the query vector. Qdrant reads it locally
    // and scores the scoped neighborhood against its compressed vectors.
    const request = (path: string, body: unknown) =>
      requestQdrantEffect(
        this.connection,
        "POST",
        `${this.collectionPath}${path}?timeout=1`,
        body,
        false,
        { timeoutMs: 1_250 },
      );
    const scrolled = yield* request("/points/scroll", {
      filter: {
        must: [filter, { has_vector: QDRANT_DENSE_VECTOR }],
      },
      limit: 1,
      with_payload: false,
      with_vector: false,
    });
    const id = yield* Effect.try({
      try: () => readSeedPointId(scrolled),
      catch: (error) => error,
    });
    if (id === undefined) return;
    yield* request("/points/query", {
      query: id,
      using: QDRANT_DENSE_VECTOR,
      filter,
      params: { hnsw_ef: 64, quantization: { rescore: false } },
      limit: 1,
      with_payload: false,
      with_vector: false,
    });
  });

  async warmConnection(options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<void> {
    const timeoutMs = options?.timeoutMs ?? 2_500;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      throw new Error("Qdrant warm-up timeout must be a positive integer");
    }
    await this.request("GET", "/readyz", undefined, true, {
      timeoutMs,
      signal: options?.signal,
    });
  }

  private async write(
    method: string,
    path: string,
    body: unknown,
  ): Promise<void> {
    const result = record(
      await this.request(
        method,
        `${this.collectionPath}${path}?wait=true&ordering=strong`,
        body,
      ),
      "write result",
    );
    if (result.status !== "completed")
      throw new Error("Qdrant write was not completed");
  }

  private request(...args: Args<typeof requestQdrant>) {
    return requestQdrant(this.connection, ...args);
  }
}
