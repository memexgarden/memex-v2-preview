import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import {
    TwitterBackgroundRemoteInterface,
    TwitterBackgroundEvent,
    TwitterBackgroundState,
} from './types'
import { TweetStorageCacheItem } from '@/features/twitter/types'
import {
    ContentEntity,
    TweetContentEntity,
} from '@app/common/features/page-interactions/types'

export interface Deps extends BackgroundModuleDeps {}

export class TwitterBackground extends LogicWithRPC<
    Deps,
    TwitterBackgroundState,
    TwitterBackgroundEvent,
    TwitterBackgroundRemoteInterface
> {
    remoteInterface: TwitterBackgroundRemoteInterface = {
        fetchTweetById: this.fetchTweetById,
        events: this.events,
    }

    constructor(deps: Deps) {
        super({ deps, initialState: {} })
    }

    async fetchTweetById(tweetId: string): Promise<TweetContentEntity | null> {
        const id = tweetId.trim()

        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return null
        }

        const cached =
            (await this.deps.storage.pageInteractions.getContentEntityByExternalId(
                id,
                userId,
            )) as TweetContentEntity | null
        if (cached) {
            return cached
        }

        const result = await this.deps.services.cloudFunctions.fetchTweet({
            tweetId: id,
        })
        if (result) {
            return result
        }

        return null
    }
}
