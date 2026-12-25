import { Effect } from "effect";
import {
  normalizePayload,
  readSeedPointId,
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
import { QdrantHttpError } from "../../core/utils/qdrant-http-error";
import * as collections from "./qdrant-collection-storage";
import {
  allowsPrivateHttp,
  requestQdrant,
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

type QdrantRequestArgs =
  Parameters<typeof requestQdrant> extends [QdrantConnection, ...infer Rest]
    ? Rest
    : never;

export interface QdrantSearchStorageConfig {
  endpoint: string;
  apiKey: string;
  collection: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * Persistence only. The synchronization queue owns per-content serialization
 * and revisions. A stop ends a read. It waits for the answer to a write that
 * was sent, and starts no later write.
 */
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
    };
  }

  getSyncTarget(): string {
    return `${this.connection.endpoint}${this.collectionPath}`;
  }

  ensureCollection() {
    return collections.ensureCollection(this.collection);
  }

  upsertPoints(
    points: QdrantPoint[],
    updateMode: "upsert" | "insert_only" = "upsert",
  ): Effect.Effect<void, unknown> {
    if (points.length === 0) return Effect.void;
    // Full upserts overwrite the entire point, including removing a previously present dense vector.
    return this.write("PUT", "/points", () => {
      validatePoints(points);
      return {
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
      };
    });
  }

  /** Runs its writes in order. A repeated call repeats them safely. */
  readonly syncPoints = Effect.fnUntraced(function* (
    this: QdrantSearchStorage,
    points: QdrantPoint[],
  ): Effect.fn.Return<void, unknown> {
    if (points.length === 0) return;
    // Atomic insert-only avoids erasing a dense vector written concurrently
    // between a point-existence read and a full upsert.
    yield* this.upsertPoints(points, "insert_only");
    const payloadGroups = new Map<string, QdrantPoint[]>();
    for (const point of points) {
      const key = JSON.stringify(point.payload);
      payloadGroups.set(key, [...(payloadGroups.get(key) ?? []), point]);
    }
    for (const groupedPoints of payloadGroups.values()) {
      const payload = groupedPoints[0].payload;
      // Publish the revision before updating vectors. Older writers then
      // fail the revision filter rather than overwriting newer text.
      yield* this.setPayload(
        {
          must: [
            { has_id: groupedPoints.map((point) => point.id) },
            { key: "revision", range: { lte: payload.revision } },
          ],
        },
        payload,
      );
      yield* this.write("PUT", "/points/vectors", () => ({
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
      }));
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
    return this.write("PUT", "/points/vectors", () => ({
      points: updates.map((update) => ({
        id: update.id,
        vector: { [QDRANT_DENSE_VECTOR]: update.dense },
      })),
    }));
  }

  private readExistingPointIds(
    ids: string[],
  ): Effect.Effect<Set<string>, unknown> {
    return this.request("POST", `${this.collectionPath}/points`, {
      ids,
      with_payload: false,
      with_vector: false,
    }).pipe(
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
    return this.write("POST", "/points/vectors/delete", () => {
      validateId(id);
      // A filter also accepts an ID that has no point.
      return {
        filter: { must: [{ has_id: [id] }] },
        vector: [QDRANT_DENSE_VECTOR],
      };
    });
  }

  deleteContentPoints(
    contentId: string,
    keepPointIds: string[] = [],
    maxRevision?: number,
  ): Effect.Effect<void, unknown> {
    return this.write("POST", "/points/delete", () => {
      validateId(contentId);
      keepPointIds.forEach(validateId);
      return {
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
      };
    });
  }

  deletePoints(ids: string[]): Effect.Effect<void, unknown> {
    if (!ids.length) return Effect.void;
    return this.write("POST", "/points/delete", () => {
      ids.forEach(validateId);
      return { points: ids };
    });
  }

  setPayload(
    filter: QdrantFilter,
    payload: Partial<QdrantPayload>,
  ): Effect.Effect<void, unknown> {
    return this.write("POST", "/points/payload", () => ({
      filter,
      payload: normalizePayload(payload),
    }));
  }

  /**
   * Updates payload fields for all points of one content entity without
   * touching or re-uploading dense or sparse vectors.
   */
  setPayloadByContentId(
    contentId: string,
    payload: { user_ids: string[]; revision?: number },
    options?: { maxRevision?: number },
  ): Effect.Effect<void, unknown> {
    return attemptSync(() => {
      validateId(contentId);
      if (
        options?.maxRevision !== undefined &&
        (!Number.isSafeInteger(options.maxRevision) || options.maxRevision < 0)
      ) {
        throw new Error(
          "Qdrant max revision must be a nonnegative safe integer",
        );
      }
      return validateUserIds(payload.user_ids);
    }).pipe(
      Effect.flatMap((normalizedUserIds) =>
        this.setPayload(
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
        ),
      ),
    );
  }

  queryBatch(
    queries: QdrantSearchQuery[],
  ): Effect.Effect<QdrantSearchHit[][], unknown> {
    if (!queries.length) return Effect.succeed([]);
    return this.read({
      path: "/points/query/batch",
      body: () => ({
        searches: queries.map((query) => buildSearchQueryRequest(query)),
      }),
      parse: (results) => {
        if (!Array.isArray(results) || results.length !== queries.length)
          throw new Error("Invalid Qdrant query batch response");
        return results.map((result) => {
          const { points } = record(result, "query result");
          if (!Array.isArray(points))
            throw new Error("Invalid Qdrant query points");
          return points.map((value) => parseSearchHit(value));
        });
      },
    });
  }

  /**
   * Chunk ids and scores only. Reading point payloads is what makes Qdrant
   * reach the disk when its memory-mapped payload pages went cold.
   */
  queryChunkScores(
    query: QdrantSearchQuery,
  ): Effect.Effect<QdrantChunkScore[], unknown> {
    return this.read({
      path: "/points/query",
      body: () => ({ ...buildSearchQueryRequest(query), with_payload: false }),
      parse: (value) => {
        const result = record(value, "query result");
        if (!Array.isArray(result.points))
          throw new Error("Invalid Qdrant query points");
        return result.points.map((item): QdrantChunkScore => {
          const point = record(item, "query point");
          if (
            typeof point.id !== "string" ||
            typeof point.score !== "number" ||
            !Number.isFinite(point.score)
          )
            throw new Error("Invalid Qdrant query point fields");
          validateId(point.id);
          return { id: point.id, score: point.score };
        });
      },
    });
  }

  queryGroups(
    query: QdrantGroupedSearchQuery,
  ): Effect.Effect<QdrantSearchGroup[], unknown> {
    return this.read({
      path: "/points/query/groups",
      body: () => {
        if (query.groupBy !== "content_id")
          throw new Error("Unsupported Qdrant group_by field");
        if (!Number.isSafeInteger(query.groupSize) || query.groupSize <= 0)
          throw new Error("Qdrant group size must be positive");
        return {
          ...buildSearchQueryRequest(query),
          group_by: query.groupBy,
          group_size: query.groupSize,
        };
      },
      parse: (value) => {
        const result = record(value, "query groups result");
        if (!Array.isArray(result.groups))
          throw new Error("Invalid Qdrant query groups response");
        return result.groups.map((item): QdrantSearchGroup => {
          const group = record(item, "query group");
          if (typeof group.id !== "string" || !Array.isArray(group.hits))
            throw new Error("Invalid Qdrant query group fields");
          validateId(group.id);
          return {
            id: group.id,
            hits: group.hits.map((hit) => parseSearchHit(hit)),
          };
        });
      },
    });
  }

  /** The first query that fails ends the others. */
  queryGroupsBatch(
    queries: QdrantGroupedSearchQuery[],
  ): Effect.Effect<QdrantSearchGroup[][], unknown> {
    return Effect.forEach(queries, (query) => this.queryGroups(query), {
      concurrency: "unbounded",
    });
  }

  getCollectionInfo() {
    return collections.getCollectionInfo(this.collection);
  }

  getMemoryMetrics(): Effect.Effect<Record<string, number>, unknown> {
    return this.getMetrics().pipe(
      Effect.map((response) => {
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
      }),
    );
  }

  getMetrics(): Effect.Effect<string, unknown> {
    return this.request("GET", "/metrics", undefined, true).pipe(
      Effect.flatMap((metrics) =>
        typeof metrics === "string"
          ? Effect.succeed(metrics)
          : Effect.fail(new Error("Invalid Qdrant metrics response")),
      ),
    );
  }

  countPoints(filter?: QdrantFilter): Effect.Effect<number, unknown> {
    return this.read({
      path: "/points/count",
      body: () => ({ exact: true, ...(filter ? { filter } : {}) }),
      parse: (value) => {
        const { count } = record(value, "count");
        if (
          typeof count !== "number" ||
          !Number.isSafeInteger(count) ||
          count < 0
        )
          throw new Error("Invalid Qdrant point count");
        return count;
      },
    });
  }

  createSnapshot() {
    return collections.createSnapshot(this.collection);
  }

  listSnapshots() {
    return collections.listSnapshots(this.collection);
  }

  deleteSnapshot(name: string) {
    return collections.deleteSnapshot(this.collection, name);
  }

  readonly warmLibraryIndex = Effect.fnUntraced(function* (
    this: QdrantSearchStorage,
    filter: QdrantFilter,
  ): Effect.fn.Return<void, unknown> {
    if (resolveQdrantMemoryModeProfile().mode !== "tenant") return;

    // Use an existing point as the query vector. Qdrant reads it locally
    // and scores the scoped neighborhood against its compressed vectors.
    const request = (path: string, body: unknown) =>
      this.request(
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

  warmConnection(options?: {
    timeoutMs?: number;
  }): Effect.Effect<void, unknown> {
    const timeoutMs = options?.timeoutMs ?? 2_500;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      return Effect.fail(
        new Error("Qdrant warm-up timeout must be a positive integer"),
      );
    }
    return this.request("GET", "/readyz", undefined, true, { timeoutMs }).pipe(
      Effect.asVoid,
    );
  }

  /** Both functions can throw, for a wrong input and for a wrong answer. */
  private read<A>({
    path,
    body,
    parse,
  }: {
    path: string;
    body: () => unknown;
    parse: (result: unknown) => A;
  }): Effect.Effect<A, unknown> {
    return attemptSync(body).pipe(
      Effect.flatMap((input) =>
        this.request("POST", `${this.collectionPath}${path}`, input),
      ),
      Effect.flatMap((result) => attemptSync(() => parse(result))),
    );
  }

  /** `body` can throw for a wrong input. */
  private write(
    method: string,
    path: string,
    body: () => unknown,
  ): Effect.Effect<void, unknown> {
    return attemptSync(body).pipe(
      Effect.flatMap((input) =>
        this.request(
          method,
          `${this.collectionPath}${path}?wait=true&ordering=strong`,
          input,
        ),
      ),
      Effect.flatMap((result) =>
        attemptSync(() => {
          if (record(result, "write result").status !== "completed")
            throw new Error("Qdrant write was not completed");
        }),
      ),
      Effect.uninterruptible,
    );
  }

  private request(...args: QdrantRequestArgs) {
    return requestQdrant(this.connection, ...args);
  }
}
