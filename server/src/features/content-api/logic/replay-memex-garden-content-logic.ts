import { Logic } from "@app/common/features/core/logic/logic";
import { Cause, Effect, Exit } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import {
  isContentApiContentType,
  type FetchedSocialContent,
} from "@app/common/features/content-api/types";
import type { MemexServicesCredential } from "@app/common/features/memex-services/types";
import { detectContentType } from "@app/common/features/core/utils/url-utils/detect-content-type";
import type {
  MemexSocialSource,
  ProviderResponseTape,
} from "../../social-content/types";

import { MemexGardenNotConnectedError } from "../utils/memex-garden-not-connected-error";
type Dependencies = {
  source: MemexSocialSource | undefined;
  responseTape: Pick<
    ProviderResponseTape,
    "isReplayingProviderResponses" | "replayProviderResponses"
  >;
  readCredential: () => Promise<MemexServicesCredential | null>;
  requestContent: (
    credential: MemexServicesCredential,
    url: string,
    signal: AbortSignal,
  ) => Promise<FetchedSocialContent>;
};

/**
 * On a server whose social content comes from memex.garden: fetches each
 * social URL there first, then runs the unchanged save or fetch on the
 * recorded provider answers.
 */
export class ReplayMemexGardenContentLogic extends Logic<
  Dependencies,
  Record<string, never>
> {
  constructor(deps: Dependencies) {
    super({ deps, initialState: {} });
  }

  execute<T>(params: {
    urls: string[];
    signal: AbortSignal;
    run: () => Promise<T>;
  }): Effect.Effect<T, unknown> {
    return Effect.gen({ self: this }, function* () {
      const urls = [
        ...new Set(
          params.urls.filter((url) =>
            isContentApiContentType(detectContentType(url)),
          ),
        ),
      ];
      if (
        this.deps.source !== "memex-garden" ||
        urls.length === 0 ||
        this.deps.responseTape.isReplayingProviderResponses()
      ) {
        return yield* Effect.tryPromise({
          try: () => params.run(),
          catch: (error) => error,
        });
      }
      const credential = yield* Effect.tryPromise({
        try: () => this.deps.readCredential(),
        catch: (error) => error,
      });
      if (!credential) {
        return yield* Effect.fail(new MemexGardenNotConnectedError());
      }
      // One URL that memex.garden cannot fetch must not fail the others of
      // a batch: its own save then fails on the missing answers.
      const fetched = yield* Effect.forEach(
        urls,
        (url) =>
          Effect.exit(
            Effect.tryPromise({
              try: (effectSignal) =>
                this.deps.requestContent(
                  credential,
                  url,
                  combineSignals(params.signal, effectSignal),
                ),
              catch: (error) => error,
            }),
          ),
        { concurrency: "unbounded" },
      );
      const contents = fetched.flatMap((result) =>
        Exit.isSuccess(result) ? [result.value] : [],
      );
      const firstFailure = fetched.find((result) => Exit.isFailure(result));
      if (contents.length === 0 && firstFailure) {
        return yield* Effect.fail(Cause.squash(firstFailure.cause));
      }
      return yield* Effect.tryPromise({
        try: () =>
          this.deps.responseTape.replayProviderResponses(
            {
              providerMode: contents[0].providerMode,
              responses: contents.flatMap(
                (content) => content.providerResponses,
              ),
            },
            params.run,
          ),
        catch: (error) => error,
      });
    });
  }
}
