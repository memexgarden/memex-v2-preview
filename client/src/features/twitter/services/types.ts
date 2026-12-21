import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import { TweetStorageCacheItem } from "@/features/twitter/types";

export interface TwitterServiceInterface {
  getTweetById(tweetId: string): Promise<TweetStorageCacheItem | null>;
}
