import {
    parseTwitterMetadataRequestMessage,
    TWITTER_MAIN_WORLD_MESSAGE_SOURCE,
    type TwitterMetadataMessage,
    type TwitterPageTweetMetadata,
} from '@/features/twitter/content-script/network-bridge'

type RawRecord = Record<string, unknown>

const MAX_BUFFERED_TWEETS = 100
const MAX_TRAVERSED_PAYLOAD_NODES = 50_000
const GRAPHQL_TWEET_OPERATION_PATTERN =
    /\/(?:TweetDetail|TweetResultByRestId|TweetResultsByRestIds)(?:\?|$)/
const bufferedTweets = new Map<string, TwitterPageTweetMetadata>()

function asRecord(value: unknown): RawRecord | null {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as RawRecord)
        : null
}

function asNonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

function getNestedValue(source: unknown, keys: string[]): unknown {
    let current = source
    for (const key of keys) {
        current = asRecord(current)?.[key]
    }
    return current
}

function unwrapTweetNode(candidate: unknown): TwitterPageTweetMetadata | null {
    const visited = new Set<RawRecord>()
    let current = asRecord(candidate)

    while (current && !visited.has(current)) {
        visited.add(current)
        const metadata = normalizeTweetNode(current)
        if (metadata) {
            return metadata
        }

        current =
            asRecord(current.tweet) ??
            asRecord(getNestedValue(current, ['tweet_results', 'result'])) ??
            asRecord(current.result)
    }

    return null
}

function normalizeTweetNode(
    tweetNode: RawRecord,
): TwitterPageTweetMetadata | null {
    const legacyTweet = asRecord(tweetNode.legacy)
    const externalId =
        asNonEmptyString(tweetNode.rest_id) ??
        asNonEmptyString(legacyTweet?.id_str)
    if (!externalId || !/^\d+$/.test(externalId)) {
        return null
    }

    const noteTweetText = asNonEmptyString(
        getNestedValue(tweetNode, [
            'note_tweet',
            'note_tweet_results',
            'result',
            'text',
        ]),
    )
    const article =
        asRecord(
            getNestedValue(tweetNode, ['article', 'article_results', 'result']),
        ) ?? asRecord(getNestedValue(tweetNode, ['article', 'article_result']))
    const title = asNonEmptyString(article?.title)
    const text =
        noteTweetText ?? asNonEmptyString(legacyTweet?.full_text) ?? title
    if (!text) {
        return null
    }

    const author = asRecord(
        getNestedValue(tweetNode, ['core', 'user_results', 'result']),
    )
    const authorCore = asRecord(author?.core)
    const authorLegacy = asRecord(author?.legacy)
    const verification = asRecord(author?.verification)
    const authorId = asNonEmptyString(author?.rest_id)
    const authorName =
        asNonEmptyString(authorCore?.name) ??
        asNonEmptyString(authorLegacy?.name)
    const authorHandle =
        asNonEmptyString(authorCore?.screen_name) ??
        asNonEmptyString(authorLegacy?.screen_name)
    const authorProfileImageUrl = asNonEmptyString(
        authorLegacy?.profile_image_url_https ??
            asRecord(author?.avatar)?.image_url,
    )
    const authorVerified =
        typeof verification?.verified === 'boolean'
            ? verification.verified
            : typeof author?.is_blue_verified === 'boolean'
              ? author.is_blue_verified
              : typeof authorLegacy?.verified === 'boolean'
                ? authorLegacy.verified
                : undefined
    const authorVerifiedType = asNonEmptyString(
        verification?.verified_type ?? authorLegacy?.verified_type,
    )
    const publishedAtString = asNonEmptyString(legacyTweet?.created_at)
    const parsedPublishedAt = publishedAtString
        ? Date.parse(publishedAtString)
        : Number.NaN

    return {
        external_id: externalId,
        text,
        author_name: authorName ?? '',
        author_handle: authorHandle ?? '',
        ...(authorId ? { author_id: authorId } : {}),
        ...(authorProfileImageUrl
            ? { author_profile_image_url: authorProfileImageUrl }
            : {}),
        ...(authorVerified != null ? { author_verified: authorVerified } : {}),
        ...(authorVerifiedType
            ? { author_verified_type: authorVerifiedType }
            : {}),
        ...(title ? { title } : {}),
        ...(Number.isFinite(parsedPublishedAt)
            ? { published_at: parsedPublishedAt }
            : {}),
    }
}

function extractTweetMetadata(payload: unknown): TwitterPageTweetMetadata[] {
    const tweetsById = new Map<string, TwitterPageTweetMetadata>()
    const visited = new WeakSet<object>()
    const stack: unknown[] = [payload]
    let traversedNodeCount = 0

    while (
        stack.length > 0 &&
        traversedNodeCount < MAX_TRAVERSED_PAYLOAD_NODES
    ) {
        const current = stack.pop()
        if (current == null || typeof current !== 'object') {
            continue
        }
        if (visited.has(current)) {
            continue
        }
        visited.add(current)
        traversedNodeCount += 1

        const metadata = unwrapTweetNode(current)
        if (metadata) {
            tweetsById.set(metadata.external_id, metadata)
        }

        if (Array.isArray(current)) {
            stack.push(...current)
            continue
        }
        stack.push(...Object.values(current as RawRecord))
    }

    return Array.from(tweetsById.values())
}

function isTweetGraphqlResponseUrl(url: string): boolean {
    if (!url.includes('/i/api/graphql/')) {
        return false
    }

    try {
        return GRAPHQL_TWEET_OPERATION_PATTERN.test(new URL(url).pathname)
    } catch {
        return GRAPHQL_TWEET_OPERATION_PATTERN.test(url)
    }
}

function publishTweets(tweets: TwitterPageTweetMetadata[]): void {
    if (tweets.length === 0) {
        return
    }

    const message: TwitterMetadataMessage = {
        source: TWITTER_MAIN_WORLD_MESSAGE_SOURCE,
        type: 'tweet-metadata',
        tweets,
    }
    window.postMessage(message, window.location.origin)
}

function bufferAndPublishPayload(payload: unknown): void {
    const tweets = extractTweetMetadata(payload)
    for (const tweet of tweets) {
        bufferedTweets.delete(tweet.external_id)
        bufferedTweets.set(tweet.external_id, tweet)
    }
    while (bufferedTweets.size > MAX_BUFFERED_TWEETS) {
        const oldestTweetId = bufferedTweets.keys().next().value
        if (typeof oldestTweetId !== 'string') {
            break
        }
        bufferedTweets.delete(oldestTweetId)
    }
    publishTweets(tweets)
}

function inspectFetchResponse(response: Response): void {
    if (!response.ok || !isTweetGraphqlResponseUrl(response.url)) {
        return
    }

    void response
        .clone()
        .json()
        .then(bufferAndPublishPayload)
        .catch(() => {})
}

function installFetchObserver(): void {
    const nativeFetch = window.fetch
    window.fetch = function (...args: Parameters<typeof fetch>) {
        const responsePromise = nativeFetch(...args)
        void responsePromise.then(inspectFetchResponse).catch(() => {})
        return responsePromise
    }
}

function installXhrObserver(): void {
    const nativeOpen = XMLHttpRequest.prototype.open

    XMLHttpRequest.prototype.open = function (
        this: XMLHttpRequest,
        ...args: Parameters<XMLHttpRequest['open']>
    ) {
        const requestUrl = String(args[1] ?? '')
        if (isTweetGraphqlResponseUrl(requestUrl)) {
            this.addEventListener(
                'load',
                () => {
                    if (this.status < 200 || this.status >= 300) {
                        return
                    }

                    try {
                        const payload =
                            this.responseType === 'json'
                                ? this.response
                                : JSON.parse(this.responseText)
                        bufferAndPublishPayload(payload)
                    } catch {
                        // Ignore non-JSON and inaccessible response bodies.
                    }
                },
                { once: true },
            )
        }

        return nativeOpen.apply(this, args)
    } as XMLHttpRequest['open']
}

window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) {
        return
    }

    const request = parseTwitterMetadataRequestMessage(event.data)
    if (!request) {
        return
    }

    const tweet = bufferedTweets.get(request.tweetId)
    if (tweet) {
        publishTweets([tweet])
    }
})

installFetchObserver()
installXhrObserver()
