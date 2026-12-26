import { Effect, Stream } from "effect";
import type {
  SearchContentRawOutput,
  SearchResultEntity,
  SearchStreamEvent,
} from "@app/common/features/cloud-functions/services/types";
import { buildSearchMeta } from "@app/common/features/search/utils/stream-search";
import { getSearchResultPageSize } from "@app/common/features/search/utils";
import type { SearchBackgroundContentInput } from "../logic/types";
import {
  getChunkContextsFromStreamResults,
  getChunkMatchContextsFromStreamResults,
} from "./stream-chunk-contexts";

/**
 * Collects the events of one streamed search into one search answer. An
 * interruption closes the event stream.
 */
export function collectStreamedSearch({
  events,
  params,
}: {
  events: AsyncIterable<SearchStreamEvent>;
  params: Pick<SearchBackgroundContentInput, "offset" | "limit" | "query">;
}): Effect.Effect<SearchContentRawOutput, unknown> {
  let results: SearchResultEntity[] = [];
  let meta: SearchContentRawOutput["meta"] | undefined;
  let referencesByResultId: SearchContentRawOutput["referencesByResultId"] = {};
  let referencedEntities: SearchContentRawOutput["referencedEntities"] = [];
  let referencedTags: SearchContentRawOutput["referencedTags"] = [];
  let chunkContextsByResultId: SearchContentRawOutput["chunkContextsByResultId"] =
    {};
  let chunkMatchContextsByResultId: SearchContentRawOutput["chunkMatchContextsByResultId"] =
    {};

  const addEvent = (event: SearchStreamEvent): void => {
    if (event.type === "results") {
      results = event.results;
      referencesByResultId = event.referencesByResultId || {};
      referencedEntities = event.referencedEntities || [];
      referencedTags = event.referencedTags || [];
      chunkContextsByResultId =
        event.chunkContextsByResultId ??
        getChunkContextsFromStreamResults(event.results);
      chunkMatchContextsByResultId =
        event.chunkMatchContextsByResultId ??
        getChunkMatchContextsFromStreamResults(event.results);
      return;
    }

    if (event.type === "browse_tags") {
      referencedTags = event.tags;
      return;
    }
    if (event.type === "browse_references") {
      referencedEntities = event.referencedEntities;
      referencesByResultId = event.referencesByResultId;
      return;
    }
    if (
      event.type === "browse_detail_error" &&
      event.detail !== "note_presence"
    ) {
      throw new Error(`Could not load library card details (${event.detail})`);
    }
    if (event.type === "chunk_contexts") {
      const incomingMatchContexts = event.chunkMatchContextsByResultId;
      const incomingChunkContexts = event.chunkContextsByResultId;
      if (incomingMatchContexts) {
        const nextMatchContexts = {
          ...chunkMatchContextsByResultId,
        };
        const nextChunkContexts = { ...chunkContextsByResultId };
        for (const [resultId, matches] of Object.entries(
          incomingMatchContexts,
        )) {
          if (matches == null) {
            continue;
          }
          nextMatchContexts[resultId] = matches;
          if (incomingChunkContexts?.[resultId] == null && matches[0] != null) {
            nextChunkContexts[resultId] = matches[0];
          }
        }
        chunkMatchContextsByResultId = nextMatchContexts;
        chunkContextsByResultId = nextChunkContexts;
      }
      if (incomingChunkContexts) {
        const nextChunkContexts = { ...chunkContextsByResultId };
        for (const [resultId, context] of Object.entries(
          incomingChunkContexts,
        )) {
          if (context != null) {
            nextChunkContexts[resultId] = context;
          }
        }
        chunkContextsByResultId = nextChunkContexts;
      }
      if (incomingMatchContexts || incomingChunkContexts) {
        results = results.map((result) => {
          const nextChunkMatches = incomingMatchContexts?.[result.id];
          const nextChunkContext =
            incomingChunkContexts?.[result.id] ?? nextChunkMatches?.[0];
          if (nextChunkMatches == null && nextChunkContext == null) {
            return result;
          }
          return {
            ...result,
            ...(nextChunkContext != null
              ? { searchChunkContext: nextChunkContext }
              : {}),
            ...(nextChunkMatches != null
              ? { searchChunkMatches: nextChunkMatches }
              : {}),
          };
        });
      }
      return;
    }

    if (event.type === "complete") {
      meta = event.meta;
    }
  };

  return Stream.fromAsyncIterable(events, (error) => error).pipe(
    Stream.runForEach((event) =>
      Effect.try({ try: () => addEvent(event), catch: (error) => error }),
    ),
    Effect.map(() => ({
      results,
      extraEntities: [],
      referencesByResultId,
      referencedEntities,
      referencedTags,
      chunkContextsByResultId,
      chunkMatchContextsByResultId,
      meta:
        meta ??
        buildSearchMeta({
          offset: params.offset ?? 0,
          limit: params.limit ?? getSearchResultPageSize(params.query),
          returnedCount: results.length,
        }),
    })),
  );
}
