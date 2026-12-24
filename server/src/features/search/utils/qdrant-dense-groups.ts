import { Effect } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { mapReadsWithConcurrencyEffect } from "../../core/utils/map-with-concurrency";
import type { QdrantSearchStorageInterface } from "../storage/types";
import { stripRedundantDocumentConditions } from "./qdrant-document-conditions";
import type {
  QdrantCondition,
  QdrantFilter,
  QdrantSearchQuery,
  QdrantGroupedSearchQuery,
  QdrantSearchGroup,
} from "../types";

// Each dense search carries its query vector (~60 KB as JSON) and Qdrant
// rejects request bodies over 32 MB.
const DENSE_CHUNK_BATCH_SIZE = 128;
const DENSE_CHUNK_BATCH_CONCURRENCY = 4;

export type QdrantDenseGroupedSearchQuery = QdrantGroupedSearchQuery & {
  kind: "dense";
};

export function queryDenseGroupsEffect(
  qdrant: Pick<QdrantSearchStorageInterface, "queryBatch" | "queryGroupsBatch">,
  queries: QdrantDenseGroupedSearchQuery[],
): Effect.Effect<QdrantSearchGroup[][], unknown> {
  return Effect.gen(function* () {
    const discovered = yield* Effect.tryPromise({
      try: (signal) =>
        qdrant.queryGroupsBatch(
          queries.map((query) => ({
            ...query,
            groupSize: 1,
            hnswEf: query.limit * query.groupSize,
          })),
          { signal },
        ),
      catch: (error) => error,
    });
    const chunkSearches = discovered.flatMap((groups, index) => {
      const query = queries[index];
      const extraFilter = stripRedundantDocumentConditions(query.filter);
      return groups.map((group): QdrantSearchQuery => {
        const contentCondition: QdrantCondition = {
          key: "content_id",
          match: { value: group.id },
        };
        const filter: QdrantFilter = extraFilter
          ? {
              ...extraFilter,
              must: [contentCondition, ...(extraFilter.must ?? [])],
            }
          : { must: [contentCondition] };
        return {
          kind: "dense",
          vector: query.vector,
          filter,
          limit: query.groupSize,
          ...(query.scoreThreshold == null
            ? {}
            : { scoreThreshold: query.scoreThreshold }),
        };
      });
    });
    const batches: QdrantSearchQuery[][] = [];
    for (
      let start = 0;
      start < chunkSearches.length;
      start += DENSE_CHUNK_BATCH_SIZE
    )
      batches.push(chunkSearches.slice(start, start + DENSE_CHUNK_BATCH_SIZE));
    const chunkHits = (yield* mapReadsWithConcurrencyEffect({
      items: batches,
      concurrency: DENSE_CHUNK_BATCH_CONCURRENCY,
      mapper: (batch) =>
        Effect.tryPromise({
          try: (signal) => qdrant.queryBatch(batch, { signal }),
          catch: (error) => error,
        }),
    })).flat();
    let next = 0;
    // A document deleted between the two steps has no chunks left.
    return discovered.map((groups) =>
      groups.flatMap((group) => {
        const hits = chunkHits[next++];
        return hits.length ? [{ id: group.id, hits }] : [];
      }),
    );
  });
}

/**
 * Dense grouped search in two steps. Qdrant's grouped search keeps searching
 * until each of the best groups holds `groupSize` chunks, which a document
 * with fewer chunks never does, so it spends all its rounds. Instead, find
 * the documents with one chunk each, as wide as the grouped search's first
 * round, then score each found document's best chunks with a search filtered
 * to that document (exact, since it covers only that document's chunks).
 */
export function queryDenseGroups(
  qdrant: Pick<QdrantSearchStorageInterface, "queryBatch" | "queryGroupsBatch">,
  queries: QdrantDenseGroupedSearchQuery[],
  signal?: AbortSignal,
): Promise<QdrantSearchGroup[][]> {
  if (signal?.aborted) {
    return runBoundaryEffect(Effect.interrupt, { signal });
  }
  return runBoundaryEffect(
    queryDenseGroupsEffect(qdrant, queries),
    signal ? { signal } : undefined,
  );
}
