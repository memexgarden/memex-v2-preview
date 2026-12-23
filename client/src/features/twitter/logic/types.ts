import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type { TweetContentEntity } from "@app/common/features/page-interactions/types";

import type { RpcCallOptions } from "@/features/web-extension-rpc/types";

export interface TwitterBackgroundEvent {
  tweetFetched: (tweet: TweetContentEntity) => void;
}

export interface TwitterBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<TwitterBackgroundEvent> {
  fetchTweetById(
    tweetId: string,
    options?: RpcCallOptions,
  ): Promise<TweetContentEntity | null>;
}

export interface TwitterBackgroundState {}
