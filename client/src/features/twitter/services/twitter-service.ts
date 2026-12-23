import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import type { BackgroundServicesDeps } from "@/features/core/live/services/background/types";
import type { TwitterServiceInterface } from "./types";
import { TweetStorageCacheItem } from "@/features/twitter/types";

export interface Deps extends BackgroundServicesDeps {}

export class TwitterService implements TwitterServiceInterface {
  constructor(private readonly deps: Deps) {}

  async getTweetById(tweetId: string): Promise<TweetStorageCacheItem | null> {
    const { cloudFunctions } = this.deps.getServices();
    return cloudFunctions.fetchTweet({ tweetId });
  }
}
