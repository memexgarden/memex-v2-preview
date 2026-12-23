import type {
  ContentEntity,
  ContentReferences,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type {
  SearchChunkMatchContextsByResultId,
  SearchResultEntity,
  SearchStreamEvent,
} from "../../cloud-functions/services/types";
import { buildSearchMeta, type PreparedSearchRequest } from "./stream-search";

export type PreparedSearchStreamDeps = {
  executePreparedSearch(
    prepared: PreparedSearchRequest,
    options?: { includeExtraEntities?: boolean },
  ): Promise<{
    results: SearchResultEntity[];
    extraEntities: ContentEntity[];
    referencedEntities?: ContentEntity[];
    referencedTags?: TagEntity[];
    referencesByContentEntityId?: NonNullable<
      ContentReferences["referencesByContentEntityId"]
    >;
    chunkMatches: Array<{
      resultId: string;
      contentEntityId: string;
      sourceContentEntityId: string;
    }>;
    exactChunkMatchesByResultId?: SearchChunkMatchContextsByResultId;
    nextLibraryBrowseCursor?: string;
  }>;
};

/** Runs a prepared search and gives its events: the results, then the end. */
export async function* streamPreparedSearchEvents(
  deps: PreparedSearchStreamDeps,
  prepared: PreparedSearchRequest,
): AsyncIterableIterator<SearchStreamEvent> {
  const {
    results,
    exactChunkMatchesByResultId,
    referencedEntities,
    referencedTags,
    referencesByContentEntityId,
    nextLibraryBrowseCursor,
  } = await deps.executePreparedSearch(prepared, {
    includeExtraEntities: false,
  });
  const referencesByResultId =
    referencesByContentEntityId &&
    Object.fromEntries(
      Object.entries(referencesByContentEntityId).map(
        ([contentEntityId, references]) => [
          contentEntityId,
          {
            contentEntityIds: references.contentEntityIds,
            tagIds: references.tagIds,
          },
        ],
      ),
    );

  yield {
    type: "results",
    results,
    ...(referencesByResultId != null ? { referencesByResultId } : {}),
    ...(referencedEntities != null ? { referencedEntities } : {}),
    ...(referencedTags != null ? { referencedTags } : {}),
    ...(exactChunkMatchesByResultId != null
      ? { chunkMatchContextsByResultId: exactChunkMatchesByResultId }
      : {}),
    meta: {
      offset: prepared.offset,
      limit: prepared.limit,
      returnedCount: results.length,
      nextLibraryBrowseCursor,
    },
  };

  yield {
    type: "complete",
    meta: {
      ...buildSearchMeta({
        offset: prepared.offset,
        limit: prepared.limit,
        returnedCount: results.length,
      }),
      nextLibraryBrowseCursor,
    },
  };
}
