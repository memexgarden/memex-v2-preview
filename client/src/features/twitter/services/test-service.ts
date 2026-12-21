import type { TweetStorageCacheItem } from '@/features/twitter/types'
import type { TwitterServiceInterface } from './types'

export class TestTwitterService implements TwitterServiceInterface {
    private tweetsById = new Map<string, TweetStorageCacheItem | null>()

    setTweetById(tweetId: string, tweet: TweetStorageCacheItem | null) {
        this.tweetsById.set(tweetId, tweet)
    }

    async getTweetById(tweetId: string): Promise<TweetStorageCacheItem | null> {
        return this.tweetsById.get(tweetId) ?? null
    }
}
