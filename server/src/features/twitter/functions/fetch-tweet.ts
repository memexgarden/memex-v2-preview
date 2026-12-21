import type {
    FetchTweetInput,
    FetchTweetOutput,
} from '@app/common/features/twitter/backend/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function fetchTweet(
    payload: FetchTweetInput,
    deps: FunctionHandlerDeps,
): Promise<FetchTweetOutput> {
    const { tweetId } = payload
    if (!tweetId) {
        throw new Error('tweetId is required')
    }

    return deps.twitterWorkflow.fetchTweet(tweetId, deps.userId)
}

export const fetchTweetOptions: FunctionHandlerOptions = { requiresAuth: true }
