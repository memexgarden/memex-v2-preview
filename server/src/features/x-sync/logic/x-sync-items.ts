import type {
    PrefetchedXPost,
    PrefetchedXProfile,
    SaveContentItemInput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'
import type { XAuth, XPostPage, XRawRecord } from '../services'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { UserXApiAccess } from '../../twitter/types'

const PAGE_SIZES = [1, 5, 20, 100]
const X_EPOCH_MS = 1288834974657n

export function snowflakeForNow(): string {
    return ((BigInt(Date.now()) - X_EPOCH_MS) << 22n).toString()
}

export function describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function isRetweet(post: XRawRecord): string | null {
    const references = Array.isArray(post.referenced_tweets)
        ? (post.referenced_tweets as XRawRecord[])
        : []
    const retweeted = references.find((entry) => entry.type === 'retweeted')
    return typeof retweeted?.id === 'string' ? retweeted.id : null
}

function buildPrefetchedPost(
    post: XRawRecord,
    includes: PrefetchedXPost['includes'],
): PrefetchedXPost {
    return { data: post, includes }
}

export function buildPostItem(params: {
    post: XRawRecord
    includes: PrefetchedXPost['includes']
    tagIds: string[]
}): SaveContentItemInput | null {
    const externalId = params.post.id
    if (typeof externalId !== 'string') {
        return null
    }

    return {
        data: { type: 'twitter', external_id: externalId },
        tag_ids: params.tagIds,
        prefetchedXPost: buildPrefetchedPost(params.post, params.includes),
    }
}

export function buildProfileItem(
    profile: PrefetchedXProfile,
    tagIds: string[],
): SaveContentItemInput {
    return {
        data: {
            type: 'twitterProfile',
            external_id:
                normalizeTwitterHandle(profile.username) ?? profile.username,
            author_handle: profile.username,
        },
        tag_ids: tagIds,
        prefetchedXProfile: profile,
    }
}

type OwnKeyAuth = {
    // User-context auth for reads and like subscriptions.
    user: XAuth
    // App-only auth of the user's app for its webhook and subscriptions.
    app: XAuth
}

export function toOwnKeyAuth(access: UserXApiAccess): OwnKeyAuth {
    if (access.source !== 'own_keys') {
        throw new Error('Add your own X API keys first')
    }
    const oauth1 = access.keys.oauth1
    if (!oauth1) {
        throw new Error(
            'Add your X API key, API key secret, access token and access token secret first',
        )
    }

    return {
        user: { kind: 'oauth1', ...oauth1 },
        app: { kind: 'oauth2', accessToken: access.keys.bearerToken },
    }
}

// Walks a newest-first feed in growing pages and stops at the first known
// item, so an unchanged feed costs a single smallest-size read.
export async function collectNewItems<Item>(params: {
    logger: Pick<LoggerServiceInterface, 'warn'>
    findKnownIds(ids: string[]): Promise<string[]>
    limit: number
    minPageSize: number
    getId(item: Item): string | null
    list(page: {
        maxResults: number
        paginationToken?: string
    }): Promise<{ items: Item[]; nextToken?: string }>
}): Promise<Item[]> {
    const collected: Item[] = []
    const sizes = PAGE_SIZES.filter((size) => size >= params.minPageSize)
    let paginationToken: string | undefined
    let sizeIndex = 0

    while (collected.length < params.limit) {
        const page = await params.list({
            maxResults: sizes[sizeIndex],
            paginationToken,
        })
        const known = new Set(
            await params.findKnownIds(
                page.items.flatMap((item) => params.getId(item) ?? []),
            ),
        )
        for (const item of page.items) {
            const id = params.getId(item)
            if (id && known.has(id)) {
                return collected
            }
            collected.push(item)
        }
        if (!page.nextToken || page.items.length === 0) {
            return collected
        }
        paginationToken = page.nextToken
        sizeIndex = Math.min(sizeIndex + 1, sizes.length - 1)
    }

    params.logger.warn(
        '[x-sync] Reached the new-item limit before a known item',
        { limit: params.limit },
    )
    return collected.slice(0, params.limit)
}

export function buildOwnPostItems(params: {
    posts: XRawRecord[]
    includes: XPostPage['includes']
    postTagId: string | null
    retweetTagId: string | null
}): SaveContentItemInput[] {
    const tweetsById = new Map(
        (params.includes.tweets ?? []).map((tweet) => [tweet.id, tweet]),
    )
    return params.posts.toReversed().flatMap((post) => {
        const retweetedId = isRetweet(post)
        if (retweetedId) {
            const original = tweetsById.get(retweetedId)
            const item =
                original && params.retweetTagId
                    ? buildPostItem({
                          post: original,
                          includes: params.includes,
                          tagIds: [params.retweetTagId],
                      })
                    : null
            return item ? [item] : []
        }

        const item = params.postTagId
            ? buildPostItem({
                  post,
                  includes: params.includes,
                  tagIds: [params.postTagId],
              })
            : null
        return item ? [item] : []
    })
}
