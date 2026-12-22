import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type { TweetContentEntity } from "@app/common/features/page-interactions/types";

export interface TwitterBackgroundEvent {
  tweetFetched: (tweet: TweetContentEntity) => void;
}

export interface TwitterBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<TwitterBackgroundEvent> {
  fetchTweetById(tweetId: string): Promise<TweetContentEntity | null>;
}

export interface TwitterBackgroundState {}
