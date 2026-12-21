import type {
  SearchChunkContextsByResultId,
  SearchChunkMatchContextsByResultId,
  SearchResultEntity,
} from "@app/common/features/cloud-functions/services/types";

export function getChunkContextsFromStreamResults(
  results: SearchResultEntity[],
): SearchChunkContextsByResultId {
  return Object.fromEntries(
    results.flatMap((result) =>
      result.searchChunkMatches?.[0]
        ? [[result.id, result.searchChunkMatches[0]]]
        : result.searchChunkContext
          ? [[result.id, result.searchChunkContext]]
          : [],
    ),
  );
}

export function getChunkMatchContextsFromStreamResults(
  results: SearchResultEntity[],
): SearchChunkMatchContextsByResultId {
  return Object.fromEntries(
    results.flatMap((result) =>
      result.searchChunkMatches?.length
        ? [[result.id, result.searchChunkMatches]]
        : [],
    ),
  );
}
