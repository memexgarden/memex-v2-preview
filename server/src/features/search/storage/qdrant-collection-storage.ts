import { Effect } from "effect";
import {
  QDRANT_DENSE_DIMENSIONS,
  QDRANT_DENSE_VECTOR,
  QDRANT_LEXICAL_VECTOR,
} from "../utils/qdrant-search-types";
import {
  denseQuantizationConfig,
  hasExpectedDenseQuantization,
  resolveQdrantMemoryModeProfile,
} from "../utils/qdrant-memory-mode";
import { QdrantHttpError } from "../utils/qdrant-http-error";
import { optionalRecord, record } from "../utils/qdrant-search-helpers";
import type {
  QdrantCollectionStorageInfo,
  QdrantCollectionInfo,
  QdrantSnapshot,
} from "../types";

export interface QdrantCollectionDeps {
  request: (method: string, path: string, body?: unknown) => Promise<unknown>;
  collectionPath: string;
}

const PAYLOAD_INDEXES: Record<
  string,
  "keyword" | "integer" | "bool" | "datetime" | "uuid"
> = {
  content_id: "keyword",
  revision: "integer",
  chunk_type: "keyword",
  user_ids: "uuid",
};

function extractCollectionStorageInfo(
  info: Record<string, unknown>,
): QdrantCollectionStorageInfo | undefined {
  const config = optionalRecord(info.config);
  if (!config) return undefined;
  const params = optionalRecord(config.params);
  const vectors = optionalRecord(params?.vectors);
  const dense = optionalRecord(vectors?.[QDRANT_DENSE_VECTOR]);
  const sparseVectors = optionalRecord(params?.sparse_vectors);
  const lexical = optionalRecord(sparseVectors?.[QDRANT_LEXICAL_VECTOR]);
  const lexicalIndex = optionalRecord(lexical?.index);
  return {
    denseOnDisk: typeof dense?.on_disk === "boolean" ? dense.on_disk : null,
    lexicalIndexOnDisk:
      typeof lexicalIndex?.on_disk === "boolean" ? lexicalIndex.on_disk : null,
    onDiskPayload:
      typeof params?.on_disk_payload === "boolean"
        ? params.on_disk_payload
        : null,
    quantization: config.quantization_config ?? null,
  };
}

function snapshot(value: unknown): QdrantSnapshot {
  const result = record(value, "snapshot");
  if (
    typeof result.name !== "string" ||
    typeof result.size !== "number" ||
    !Number.isFinite(result.size) ||
    result.size < 0
  ) {
    throw new Error("Invalid Qdrant snapshot");
  }
  const creationTime =
    typeof result.creation_time === "string" ? result.creation_time : null;
  return {
    name: result.name,
    size: result.size,
    checksum: typeof result.checksum === "string" ? result.checksum : null,
    // Qdrant serializes UTC snapshot times as a naive ISO datetime.
    creationTime:
      creationTime && !/(?:Z|[+-]\d\d:\d\d)$/.test(creationTime)
        ? `${creationTime}Z`
        : creationTime,
  };
}

const COLLECTION_READY_TIMEOUT_MS = 30_000;
const COLLECTION_READY_POLL_MS = 25;

function hasActiveShards(value: unknown): boolean {
  const cluster = record(value, "collection shards");
  if (
    typeof cluster.shard_count !== "number" ||
    !Array.isArray(cluster.local_shards) ||
    !Array.isArray(cluster.remote_shards)
  )
    throw new Error("Invalid Qdrant collection shards");
  const active = [...cluster.local_shards, ...cluster.remote_shards]
    .map((shard) => record(shard, "collection shard"))
    .filter(({ state }) => state === "Active");
  return (
    cluster.shard_count > 0 &&
    new Set(active.map(({ shard_id }) => shard_id)).size === cluster.shard_count
  );
}

export function ensureCollectionEffect({
  request: sendRequest,
  collectionPath,
}: QdrantCollectionDeps): Effect.Effect<void, unknown> {
  const request = (...args: Parameters<typeof sendRequest>) =>
    Effect.tryPromise({
      try: () => sendRequest(...args),
      catch: (error) => error,
    });
  return Effect.gen(function* () {
    const memoryProfile = resolveQdrantMemoryModeProfile();
    const targetQuantization = denseQuantizationConfig(
      memoryProfile.quantizationAlwaysRam,
    );
    const exists = record(
      yield* request("GET", `${collectionPath}/exists`),
      "collection existence",
    );
    if (typeof exists.exists !== "boolean")
      return yield* Effect.fail(
        new Error("Invalid Qdrant collection existence"),
      );
    let createdHere = false;
    if (!exists.exists) {
      createdHere = yield* request("PUT", collectionPath, {
        vectors: {
          [QDRANT_DENSE_VECTOR]: {
            size: QDRANT_DENSE_DIMENSIONS,
            distance: "Cosine",
            // Keep raw float32 vectors on disk; quantization/indexes follow memory mode.
            on_disk: true,
          },
        },
        sparse_vectors: {
          [QDRANT_LEXICAL_VECTOR]: {
            modifier: "idf",
            index: { on_disk: memoryProfile.sparseIndexOnDisk },
          },
        },
        quantization_config: targetQuantization,
        on_disk_payload: memoryProfile.onDiskPayload,
        // Shared points belong to overlapping scopes; retain the ordinary cross-scope HNSW graph.
        hnsw_config: {
          m: 16,
          ef_construct: 100,
          ...(memoryProfile.hnswOnDisk ? { on_disk: true } : {}),
        },
        replication_factor: 1,
        write_consistency_factor: 1,
      }).pipe(
        Effect.as(true),
        // Another process created the collection after the check.
        Effect.catchIf(
          (error) => error instanceof QdrantHttpError && error.status === 409,
          () => Effect.succeed(false),
        ),
      );
    }
    if (!createdHere) {
      // Qdrant lists a new collection before its shards can answer a read.
      yield* Effect.gen(function* () {
        while (
          !hasActiveShards(yield* request("GET", `${collectionPath}/cluster`))
        )
          yield* Effect.sleep(COLLECTION_READY_POLL_MS);
      }).pipe(
        Effect.timeoutOrElse({
          duration: COLLECTION_READY_TIMEOUT_MS,
          orElse: () =>
            Effect.fail(new Error("Qdrant collection did not become ready")),
        }),
      );
    }
    const info = record(
      yield* request("GET", collectionPath),
      "collection info",
    );
    const config = record(info.config, "collection config");
    const params = record(config.params, "collection params");
    const dense = record(
      record(params.vectors, "vectors")[QDRANT_DENSE_VECTOR],
      "dense vector config",
    );
    const lexical = record(
      record(params.sparse_vectors, "sparse vectors")[QDRANT_LEXICAL_VECTOR],
      "lexical vector config",
    );
    if (
      dense.size !== QDRANT_DENSE_DIMENSIONS ||
      dense.distance !== "Cosine" ||
      lexical.modifier !== "idf"
    ) {
      return yield* Effect.fail(
        new Error(
          "Qdrant collection is incompatible; use a new collection version",
        ),
      );
    }
    const lexicalIndex = optionalRecord(lexical.index);
    const hnswConfig = optionalRecord(config.hnsw_config);
    const patch: Record<string, unknown> = {};
    if (memoryProfile.mode === "tenant" && dense.on_disk !== true) {
      // Unpinned quantization inherits the raw vector's placement.
      patch.vectors = { [QDRANT_DENSE_VECTOR]: { on_disk: true } };
    }
    if (
      !hasExpectedDenseQuantization(config, memoryProfile.quantizationAlwaysRam)
    ) {
      patch.quantization_config = targetQuantization;
    }
    if (lexicalIndex?.on_disk !== memoryProfile.sparseIndexOnDisk) {
      patch.sparse_vectors = {
        [QDRANT_LEXICAL_VECTOR]: {
          index: { on_disk: memoryProfile.sparseIndexOnDisk },
        },
      };
    }
    if (params.on_disk_payload !== memoryProfile.onDiskPayload) {
      patch.params = { on_disk_payload: memoryProfile.onDiskPayload };
    }
    if (Boolean(hnswConfig?.on_disk) !== memoryProfile.hnswOnDisk) {
      patch.hnsw_config = { on_disk: memoryProfile.hnswOnDisk };
    }
    if (Object.keys(patch).length > 0) {
      const updated = yield* request("PATCH", collectionPath, patch);
      if (updated !== true) {
        return yield* Effect.fail(
          new Error("Qdrant collection update was not completed"),
        );
      }
    }
    const schema = record(info.payload_schema, "payload schema");
    for (const [field, type] of Object.entries(PAYLOAD_INDEXES)) {
      const tenant = field === "user_ids" && memoryProfile.mode === "tenant";
      const onDisk = !tenant && memoryProfile.payloadIndexOnDisk;
      if (schema[field] != null) {
        const existing = record(schema[field], "payload index");
        if (existing.data_type !== type) {
          return yield* Effect.fail(
            new Error(`Qdrant payload index ${field} has an incompatible type`),
          );
        }
        const indexParams = optionalRecord(existing.params);
        if (
          Boolean(indexParams?.on_disk) === onDisk &&
          Boolean(indexParams?.is_tenant) === tenant
        ) {
          continue;
        }
        yield* request(
          "DELETE",
          `${collectionPath}/index/${encodeURIComponent(field)}?wait=true`,
        );
      }
      const fieldSchema = tenant
        ? { type, is_tenant: true, on_disk: false }
        : onDisk
          ? { type, on_disk: true }
          : type;
      const created = record(
        yield* request("PUT", `${collectionPath}/index?wait=true`, {
          field_name: field,
          field_schema: fieldSchema,
        }),
        "index result",
      );
      if (created.status !== "completed")
        return yield* Effect.fail(
          new Error(`Qdrant payload index ${field} was not completed`),
        );
    }
  });
}

export async function getCollectionInfo({
  request,
  collectionPath,
}: QdrantCollectionDeps): Promise<QdrantCollectionInfo> {
  const info = record(await request("GET", collectionPath), "collection info");
  if (typeof info.status !== "string")
    throw new Error("Invalid Qdrant collection status");
  const storage = extractCollectionStorageInfo(info);
  return {
    status: info.status,
    optimizerStatus: info.optimizer_status,
    pointsCount:
      typeof info.points_count === "number" ? info.points_count : null,
    indexedVectorsCount:
      typeof info.indexed_vectors_count === "number"
        ? info.indexed_vectors_count
        : null,
    ...(storage ? { storage } : {}),
  };
}

export async function createSnapshot({
  request,
  collectionPath,
}: QdrantCollectionDeps): Promise<QdrantSnapshot> {
  return snapshot(
    await request("POST", `${collectionPath}/snapshots?wait=true`),
  );
}

export async function listSnapshots({
  request,
  collectionPath,
}: QdrantCollectionDeps): Promise<QdrantSnapshot[]> {
  const results = await request("GET", `${collectionPath}/snapshots`);
  if (!Array.isArray(results)) throw new Error("Invalid Qdrant snapshot list");
  return results.map(snapshot);
}

export async function deleteSnapshot(
  { request, collectionPath }: QdrantCollectionDeps,
  name: string,
): Promise<void> {
  if (!/^[a-zA-Z0-9_.-]+$/.test(name) || name === "." || name === "..")
    throw new Error("Invalid Qdrant snapshot name");
  const result = await request(
    "DELETE",
    `${collectionPath}/snapshots/${encodeURIComponent(name)}?wait=true`,
  );
  if (result !== true)
    throw new Error("Qdrant snapshot deletion was not completed");
}
