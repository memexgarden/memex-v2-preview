import { Effect } from "effect";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import {
  TwitterBackgroundRemoteInterface,
  TwitterBackgroundEvent,
  TwitterBackgroundState,
} from "./types";
import { TweetStorageCacheItem } from "@/features/twitter/types";
import {
  ContentEntity,
  TweetContentEntity,
} from "@app/common/features/page-interactions/types";

export interface Deps extends BackgroundModuleDeps {}

export class TwitterBackgroundLogic extends LogicWithRPC<
  Deps,
  TwitterBackgroundState,
  TwitterBackgroundEvent,
  TwitterBackgroundRemoteInterface
> {
  remoteInterface: TwitterBackgroundRemoteInterface = {
    fetchTweetById: this.fetchTweetById,
    events: this.events,
  };

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
  }

  fetchTweetById(tweetId: string): Promise<TweetContentEntity | null> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(this.fetchTweetByIdEffect(tweetId.trim()), signal),
    );
  }

  private fetchTweetByIdEffect(
    tweetId: string,
  ): Effect.Effect<TweetContentEntity | null, unknown> {
    const { services, storage } = this.deps;
    return Effect.gen(function* () {
      const user = yield* Effect.tryPromise({
        try: () => services.auth.getCurrentUser(),
        catch: (error) => error,
      });
      const userId = user?.uid;
      if (!userId) {
        return null;
      }

      const saved = yield* Effect.tryPromise({
        try: () =>
          storage.pageInteractions.getContentEntityByExternalId(
            tweetId,
            userId,
          ),
        catch: (error) => error,
      });
      if (saved) {
        return saved as TweetContentEntity;
      }

      // The server saves the post in this call, so a submitted call finishes.
      const tweet = yield* Effect.tryPromise({
        try: () => services.cloudFunctions.fetchTweet({ tweetId }),
        catch: (error) => error,
      });
      return tweet || null;
    });
  }
}
