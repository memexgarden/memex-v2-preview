import { mapWithConcurrency } from "../../core/utils/map-with-concurrency";
import type { QdrantSearchStorage } from "../storage/qdrant-search-storage";
import { stripRedundantDocumentConditions } from "./qdrant-document-conditions";
import type {
  QdrantCondition,
  QdrantFilter,
  QdrantGroupedSearchQuery,
  QdrantSearchGroup,
  QdrantSearchQuery,
} from "./qdrant-search-types";

// Each dense search carries its query vector (~60 KB as JSON) and Qdrant
// rejects request bodies over 32 MB.
const DENSE_CHUNK_BATCH_SIZE = 128;
const DENSE_CHUNK_BATCH_CONCURRENCY = 4;

export type QdrantDenseGroupedSearchQuery = QdrantGroupedSearchQuery & {
  kind: "dense";
};

/**
 * Dense grouped search in two steps. Qdrant's grouped search keeps searching
 * until each of the best groups holds `groupSize` chunks, which a document
 * with fewer chunks never does, so it spends all its rounds. Instead, find
 * the documents with one chunk each, as wide as the grouped search's first
 * round, then score each found document's best chunks with a search filtered
 * to that document (exact, since it covers only that document's chunks).
 */
export async function queryDenseGroups(
  qdrant: Pick<QdrantSearchStorage, "queryBatch" | "queryGroupsBatch">,
  queries: QdrantDenseGroupedSearchQuery[],
  signal?: AbortSignal,
): Promise<QdrantSearchGroup[][]> {
  const discovered = await qdrant.queryGroupsBatch(
    queries.map((query) => ({
      ...query,
      groupSize: 1,
      hnswEf: query.limit * query.groupSize,
    })),
    { signal },
  );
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
  const chunkHits = (
    await mapWithConcurrency({
      items: batches,
      concurrency: DENSE_CHUNK_BATCH_CONCURRENCY,
      mapper: (batch) => qdrant.queryBatch(batch, { signal }),
    })
  ).flat();
  let next = 0;
  // A document deleted between the two steps has no chunks left.
  return discovered.map((groups) =>
    groups.flatMap((group) => {
      const hits = chunkHits[next++];
      return hits.length ? [{ id: group.id, hits }] : [];
    }),
  );
}
