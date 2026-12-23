import { Effect } from "effect";
import { QdrantHttpError } from "./qdrant-http-error";

const COLLECTION_READY_TIMEOUT_MS = 30_000;
const COLLECTION_READY_POLL_MS = 25;

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value == null || Array.isArray(value))
    throw new Error(`Invalid Qdrant ${label}`);
  return value as Record<string, unknown>;
}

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

/** Creates a missing collection, also when another process does the same. */
export function createQdrantCollectionEffect({
  request,
  collectionPath,
  definition,
}: {
  request: (
    method: string,
    path: string,
    body?: unknown,
  ) => Effect.Effect<unknown, unknown>;
  collectionPath: string;
  definition: Record<string, unknown>;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const existence = yield* request("GET", `${collectionPath}/exists`);
    const { exists } = yield* Effect.try({
      try: () => record(existence, "collection existence"),
      catch: (error) => error,
    });
    if (typeof exists !== "boolean")
      return yield* Effect.fail(
        new Error("Invalid Qdrant collection existence"),
      );
    if (!exists) {
      const createdHere = yield* request(
        "PUT",
        collectionPath,
        definition,
      ).pipe(
        Effect.as(true),
        // Another process created the collection after the check.
        Effect.catchIf(
          (error) => error instanceof QdrantHttpError && error.status === 409,
          () => Effect.succeed(false),
        ),
      );
      if (createdHere) return;
    }
    // Qdrant lists a new collection before its shards can answer a read.
    const isReady = request("GET", `${collectionPath}/cluster`).pipe(
      Effect.flatMap((cluster) =>
        Effect.try({
          try: () => hasActiveShards(cluster),
          catch: (error) => error,
        }),
      ),
    );
    yield* Effect.gen(function* () {
      while (!(yield* isReady)) yield* Effect.sleep(COLLECTION_READY_POLL_MS);
    }).pipe(
      Effect.timeoutOrElse({
        duration: COLLECTION_READY_TIMEOUT_MS,
        orElse: () =>
          Effect.fail(new Error("Qdrant collection did not become ready")),
      }),
    );
  });
}
