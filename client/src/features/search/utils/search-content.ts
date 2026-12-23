import { Effect } from "effect";
import type {
  SearchContentRawOutput,
  SearchStreamEvent,
} from "@app/common/features/cloud-functions/services/types";
import type { CommonAppDependencies } from "@/features/core/live/setup/types";
import type { SearchBackgroundContentInput } from "../logic/types";
import { collectStreamedSearch } from "./collect-streamed-search";
import {
  buildSearchFunctionInput,
  toSearchContentOutput,
} from "./search-function-request";
import {
  isAnonymousDashboardStreamSearch,
  isDirectAuthenticatedLexicalSearch,
  withExperimentalCoverageRanking,
} from "./stream-search-request";

const attempt = <Value>(
  run: (signal: AbortSignal) => Promise<Value>,
): Effect.Effect<Value, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

interface SearchContentDeps {
  services: Pick<CommonAppDependencies["services"], "auth" | "cloudFunctions">;
  isCoverageRankingEnabled: () => Promise<boolean>;
  streamSearchContent: (
    params: SearchBackgroundContentInput,
  ) => AsyncIterable<SearchStreamEvent>;
}

/** Runs one search to its complete answer. */
export const searchContent = (
  params: SearchBackgroundContentInput,
  deps: SearchContentDeps,
): Effect.Effect<SearchContentRawOutput, unknown> =>
  Effect.gen(function* () {
    const { auth, cloudFunctions } = deps.services;
    const resolvedParams = yield* attempt(() =>
      withExperimentalCoverageRanking(params, deps.isCoverageRankingEnabled),
    );
    const user = yield* attempt(() => auth.getCurrentUser());
    if (
      isAnonymousDashboardStreamSearch(resolvedParams, user) ||
      isDirectAuthenticatedLexicalSearch(resolvedParams, user)
    ) {
      return yield* attempt(() =>
        collectStreamedSearch({
          events: deps.streamSearchContent(resolvedParams),
          params: resolvedParams,
        }),
      );
    }

    const response = (yield* attempt((signal) =>
      cloudFunctions.callFunction(
        "search",
        buildSearchFunctionInput(params, resolvedParams),
        { signal, skipJwtCheck: params.demoSlug != null },
      ),
    )) as SearchContentRawOutput;
    if (!response.error) {
      return toSearchContentOutput(response, user?.uid);
    }
    if (params.enableRerank && response.errorCode === "INSUFFICIENT_CREDITS") {
      return yield* searchContent(
        { ...params, enableRerank: false, rerankWindow: undefined },
        deps,
      );
    }
    return yield* Effect.fail(new Error(response.error));
  });
