import { Effect } from "effect";
import { mapReadsWithConcurrencyEffect } from "../../core/utils/map-with-concurrency";
import type { QdrantSearchStorageInterface } from "../storage/types";
import { stripRedundantDocumentConditions } from "./qdrant-document-conditions";
import type {
  QdrantChunkScore,
  QdrantCondition,
  QdrantFilter,
  QdrantGroupedSearchQuery,
  QdrantSearchQuery,
} from "../types";

// Each dense search carries its query vector (~60 KB as JSON) and Qdrant
// rejects request bodies over 32 MB.
const DENSE_CHUNK_BATCH_SIZE = 128;
const DENSE_CHUNK_BATCH_CONCURRENCY = 4;
const MAX_DENSE_GROUP_HNSW_EF = 1_024;

export type QdrantDenseGroupedSearchQuery = QdrantGroupedSearchQuery & {
  kind: "dense";
};

export interface QdrantDenseSearchGroup {
  id: string;
  hits: QdrantChunkScore[];
}

/**
 * Dense grouped search in two steps for wide candidate pools. Find the
 * documents with one chunk each, then score each found document's best chunks
 * without fetching point payloads or rescoring float32 vectors from disk.
 */
export function queryDenseGroupsEffect(
  qdrant: Pick<
    QdrantSearchStorageInterface,
    "queryChunkScoresBatch" | "queryGroupsBatch"
  >,
  queries: QdrantDenseGroupedSearchQuery[],
): Effect.Effect<QdrantDenseSearchGroup[][], unknown> {
  if (!queries.length) return Effect.succeed([]);
  return Effect.gen(function* () {
    const discovered = yield* Effect.tryPromise({
      try: (signal) =>
        qdrant.queryGroupsBatch(
          queries.map((query) => ({
            ...query,
            groupSize: 1,
            hnswEf: Math.min(
              query.limit * query.groupSize,
              Math.max(query.limit, MAX_DENSE_GROUP_HNSW_EF),
            ),
            quantizationRescore: false,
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
          quantizationRescore: false,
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
          try: (signal) => qdrant.queryChunkScoresBatch(batch, { signal }),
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
