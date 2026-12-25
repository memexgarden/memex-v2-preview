import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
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

interface StreamSearchContentInput {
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
}

/** Reads the account and the tags of a search. A cancelled search gives null. */
function prepareStreamSearch({
  params,
  signal,
  services,
  storage,
  isCoverageRankingEnabled,
}: StreamSearchContentInput) {
  return runRpcRead(
    Effect.gen(function* () {
      const resolvedParams = yield* cacheRead(() =>
        withExperimentalCoverageRanking(params, isCoverageRankingEnabled),
      );
      const user = yield* cacheRead(() => services.auth.getCurrentUser());
      const prepared =
        user && shouldPrepareStreamSearchOnClient(resolvedParams, user)
          ? yield* cacheRead(() =>
              prepareSearchRequestBase(
                {
                  userId: user.uid,
                  getTagIdsByName: (resolvedUserId, tagNames) =>
                    storage.pageInteractions.getTagIdsByName(
                      resolvedUserId,
                      tagNames,
                    ),
                },
                resolvedParams,
              ),
            )
          : null;
      return { resolvedParams, user, prepared };
    }),
    signal,
  ).catch((error: unknown) => {
    if (signal.aborted) return null;
    throw error;
  });
}

/**
 * Streams the events of one search. A direct library read comes from the
 * database, each other search from the stream-search function.
 */
export async function* streamSearchContent(
  input: StreamSearchContentInput,
): AsyncIterableIterator<SearchStreamEvent> {
  const { signal, services, storage } = input;
  const preparation = await prepareStreamSearch(input);
  if (!preparation) return;
  const { resolvedParams, user, prepared } = preparation;
  if (prepared && isDirectClientSearch(prepared)) {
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
