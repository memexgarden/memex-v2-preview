import type { CommonAppDependencies } from "@/features/core/live/setup/types";
import type { SearchStreamEvent } from "@app/common/features/cloud-functions/services/types";
import { hydrateCompactTagEntities } from "@app/common/features/core/utils/content/compact-tag";
import { prepareSearchRequestBase } from "@app/common/features/search/utils/prepare-search-request";
import {
  streamPreparedSearchEvents,
  type PreparedSearchStreamDeps,
} from "@app/common/features/search/utils/stream-prepared-search-events";
import type { SearchBackgroundContentInput } from "../logic/types";
import { recordDashboardSearchActivity } from "./dashboard-search-warm-up";
import {
  buildStreamSearchFunctionInput,
  isDirectClientSearch,
  shouldPrepareStreamSearchOnClient,
  withExperimentalCoverageRanking,
} from "./stream-search-request";

/**
 * Streams the events of one search. A direct library read comes from the
 * database, each other search from the stream-search function.
 */
export async function* streamSearchContent({
  params,
  signal,
  services,
  storage,
  isCoverageRankingEnabled,
}: {
  params: SearchBackgroundContentInput;
  signal: AbortSignal;
  services: Pick<CommonAppDependencies["services"], "auth" | "cloudFunctions">;
  storage: {
    pageInteractions: Pick<
      CommonAppDependencies["storage"]["pageInteractions"],
      "getTagIdsByName" | "lexicalSearch" | "hybridSearch"
    >;
  };
  isCoverageRankingEnabled: () => Promise<boolean>;
}): AsyncIterableIterator<SearchStreamEvent> {
  const resolvedParams = await withExperimentalCoverageRanking(
    params,
    isCoverageRankingEnabled,
  );
  if (signal.aborted) {
    return;
  }
  const user = await services.auth.getCurrentUser();
  if (signal.aborted) {
    return;
  }
  if (user && shouldPrepareStreamSearchOnClient(resolvedParams, user)) {
    const prepared = await prepareSearchRequestBase(
      {
        userId: user.uid,
        getTagIdsByName: (resolvedUserId, tagNames) =>
          storage.pageInteractions.getTagIdsByName(resolvedUserId, tagNames),
      },
      resolvedParams,
    );
    if (signal.aborted) {
      return;
    }

    if (isDirectClientSearch(prepared)) {
      const {
        requiresServerSideSearchPrep: _requiresServerSideSearchPrep,
        ...directPrepared
      } = prepared;

      const streamDeps: PreparedSearchStreamDeps = {
        executePreparedSearch: (nextPrepared, options) => {
          const executeSearch =
            nextPrepared.searchMode === "lexical"
              ? storage.pageInteractions.lexicalSearch
              : storage.pageInteractions.hybridSearch;

          return executeSearch(nextPrepared.searchParams, {
            user_id: nextPrepared.userId,
            projection: nextPrepared.projection,
            includeExtraEntities: options?.includeExtraEntities,
            includeNotes: resolvedParams.includeNotes,
            libraryBrowseCursor: resolvedParams.libraryBrowseCursor ?? null,
          });
        },
      };
      for await (const event of streamPreparedSearchEvents(
        streamDeps,
        directPrepared,
      )) {
        yield event;
      }
      return;
    }
  }

  recordDashboardSearchActivity();
  const { stream } =
    await services.cloudFunctions.streamJsonCall<SearchStreamEvent>(
      "stream-search",
      buildStreamSearchFunctionInput(resolvedParams),
      {
        signal,
        skipJwtCheck: resolvedParams.demoSlug != null,
      },
    );

  for await (const event of stream) {
    if (event.type === "results" && event.referencedTags != null) {
      yield {
        ...event,
        referencedTags: hydrateCompactTagEntities(
          event.referencedTags,
          user?.uid,
        ),
      };
      continue;
    }
    if (event.type === "browse_tags") {
      yield {
        ...event,
        tags: hydrateCompactTagEntities(event.tags, user?.uid),
      };
      continue;
    }
    yield event;
  }
}
