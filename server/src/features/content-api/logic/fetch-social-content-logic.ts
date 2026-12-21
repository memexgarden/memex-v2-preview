import { Effect } from 'effect'
import { MANAGED_CONTENT_FETCH_USAGE_MICROS } from '@app/common/features/entitlements/constants'
import {
    isContentApiContentType,
    type ContentApiContentType,
    type FetchedSocialContent,
} from '@app/common/features/content-api/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { getContentIdForUrl } from '@app/common/features/page-interactions/utils'
import { detectContentType } from '@app/common/utils/url-utils/detect-content-type'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'
import { buildLinkedInProfileSaveEntity } from '../../linkedIn/utils/linkedin-post-enrichment-metadata'
import { toRumbleChannelEntity } from '../../rumble/utils/to-rumble-channel-entity'
import { extractMentionedTwitterHandles } from '../../twitter/utils/extract-mentioned-twitter-handles'
import type { FetchSocialContentDependencies } from '../types'

type Entity = Partial<ContentEntity>
type Related = FetchedSocialContent['relatedEntities']
type Fetched = { entity: Entity; relatedEntities: Related }

export class ContentApiError extends Error {
    readonly httpStatus = 400
    constructor(
        readonly errorCode: 'unsupported_content_type' | 'invalid_url',
        message: string,
    ) {
        super(message)
        this.name = 'ContentApiError'
    }
}

/**
 * Fetches everything a save of the URL fetches from the social provider,
 * without writing to the library, and stores it in object storage. The
 * recorded provider answers let another server save the URL from them.
 */
export class FetchSocialContentLogic {
    constructor(private readonly deps: FetchSocialContentDependencies) {}

    execute(params: {
        userId: string
        url: string
    }): Effect.Effect<FetchedSocialContent, unknown> {
        return Effect.gen({ self: this }, function* () {
            const url = params.url.trim()
            if (!URL.canParse(url)) {
                return yield* Effect.fail(
                    new ContentApiError('invalid_url', 'The URL is invalid'),
                )
            }
            const contentType = detectContentType(url)
            if (!isContentApiContentType(contentType)) {
                return yield* Effect.fail(
                    new ContentApiError(
                        'unsupported_content_type',
                        'The content API fetches social posts, profiles and videos. Save web pages and PDFs instead.',
                    ),
                )
            }
            const price = MANAGED_CONTENT_FETCH_USAGE_MICROS[contentType]
            if (!this.deps.selfHosted) {
                yield* this.fromPromise(() =>
                    this.deps.billing.assertCanStartSaveStep(
                        params.userId,
                        price,
                    ),
                )
            }
            const { result, recording } =
                yield* this.deps.recordProviderResponses(
                    this.fetchByType(params.userId, contentType, url),
                )
            const stored = yield* this.deps.storage.save(params.userId, {
                version: 1,
                url,
                contentType,
                fetchedAt: new Date().toISOString(),
                providerMode: recording.providerMode,
                entity: result.entity,
                relatedEntities: result.relatedEntities,
                providerResponses: recording.responses,
            })
            if (!this.deps.selfHosted) {
                yield* this.fromPromise(() =>
                    this.deps.billing.chargeUsageBalance({
                        userId: params.userId,
                        usageMicros: price,
                        action: 'content-api-fetch',
                        details: { url, contentType },
                    }),
                )
            }
            return stored
        })
    }

    private fromPromise<T>(work: () => Promise<T>): Effect.Effect<T, unknown> {
        return Effect.tryPromise({
            try: work,
            catch: (error) => error,
        })
    }

    // Related items are fetched as the save's enrichment fetches them. Their
    // failures do not fail the fetch: the recording keeps them, so a replayed
    // save fails on them as a live one would.
    private related(
        relatedEntities: Related,
        role: string,
        fetch: () => Effect.Effect<Entity | null | undefined, unknown>,
    ): Effect.Effect<Entity | null, never> {
        return Effect.gen(function* () {
            const entity = yield* fetch()
            if (entity) relatedEntities.push({ role, entity })
            return entity ?? null
        }).pipe(Effect.catch(() => Effect.succeed(null)))
    }

    private fetchByType(
        userId: string,
        type: ContentApiContentType,
        url: string,
    ): Effect.Effect<Fetched, unknown> {
        const externalId = getContentIdForUrl(url)
        switch (type) {
            case 'twitter':
                return this.fetchTweet(userId, externalId)
            case 'twitterProfile':
                return this.only(
                    this.twitterProfile(
                        userId,
                        normalizeTwitterHandle(externalId) ?? externalId,
                    ),
                )
            case 'youtube':
            case 'youtubeShorts':
                return this.fetchYoutube(userId, type, url, externalId)
            case 'tiktok':
                return this.only(
                    this.fromPromise(() =>
                        this.deps.providers.getTiktokVideoCoreData(externalId),
                    ),
                )
            case 'instagram':
                return this.fetchInstagram(url, externalId)
            case 'instagramProfile':
                return this.only(
                    this.fromPromise(() =>
                        this.deps.providers.getInstagramProfileData({
                            sourceUrl: url,
                            handle: externalId,
                        }),
                    ),
                )
            case 'facebook':
                return this.only(
                    this.fromPromise(() =>
                        this.deps.providers.getFacebookPostData({
                            sourceUrl: url,
                            sourceExternalId: externalId,
                        }),
                    ),
                )
            case 'linkedin':
                return this.fetchLinkedInPost(url)
            case 'linkedinProfile':
                return this.only(
                    this.fromPromise(() =>
                        this.deps.providers.getLinkedInProfileSaveData(url),
                    ),
                )
            case 'linkedinCompany':
                return this.only(
                    this.fromPromise(() =>
                        this.deps.providers.getLinkedInCompanySaveData(url),
                    ),
                )
            case 'reddit':
                return this.fetchReddit(url)
            case 'rumble':
                return this.fetchRumble(url)
        }
    }

    private only(
        entity: Effect.Effect<Entity, unknown>,
    ): Effect.Effect<Fetched, unknown> {
        return Effect.map(entity, (value) => ({
            entity: value,
            relatedEntities: [],
        }))
    }

    private twitterProfile(
        userId: string,
        handle: string,
    ): Effect.Effect<Entity, unknown> {
        return this.fromPromise(() =>
            this.deps.providers.getTwitterProfileData({
                username: handle,
                userId,
            }),
        )
    }

    // A save saves each quoted post through the save flow, and enrichment
    // saves the author and every mentioned profile of each of them.
    private fetchTweet(
        userId: string,
        tweetId: string,
    ): Effect.Effect<Fetched, unknown> {
        return Effect.gen({ self: this }, function* () {
            const relatedEntities: Related = []
            const handles = new Set<string>()
            const addHandles = (tweet: Entity) => {
                const metadata = tweet as Parameters<
                    typeof extractMentionedTwitterHandles
                >[0]
                const author = normalizeTwitterHandle(metadata.author_handle)
                if (author) handles.add(author)
                for (const handle of extractMentionedTwitterHandles(metadata)) {
                    handles.add(handle)
                }
            }
            const main = yield* this.fromPromise(() =>
                this.deps.providers.getTweetSaveData({ tweetId, userId }),
            )
            addHandles(main.entity)
            const seen = new Set([tweetId])
            let quotedId = main.quotedTweetExternalId ?? undefined
            while (quotedId && !seen.has(quotedId)) {
                seen.add(quotedId)
                const id = quotedId
                quotedId = undefined
                yield* this.related(relatedEntities, 'quoted-post', () =>
                    Effect.gen({ self: this }, function* () {
                        const quoted = yield* this.fromPromise(() =>
                            this.deps.providers.getTweetSaveData({
                                tweetId: id,
                                userId,
                            }),
                        )
                        addHandles(quoted.entity)
                        quotedId = quoted.quotedTweetExternalId ?? undefined
                        return quoted.entity
                    }),
                )
            }
            const mainAuthor = normalizeTwitterHandle(main.entity.author_handle)
            yield* Effect.forEach(
                [...handles],
                (handle) =>
                    this.related(
                        relatedEntities,
                        handle === mainAuthor ? 'author' : 'mentioned-profile',
                        () => this.twitterProfile(userId, handle),
                    ),
                { concurrency: 'unbounded' },
            )
            return { entity: main.entity, relatedEntities }
        })
    }

    private fetchYoutube(
        userId: string,
        type: 'youtube' | 'youtubeShorts',
        url: string,
        youtubeId: string,
    ): Effect.Effect<Fetched, unknown> {
        return Effect.gen({ self: this }, function* () {
            const metadata = yield* this.fromPromise(() =>
                this.deps.providers.getYoutubeMetadata({ userId, youtubeId }),
            )
            const captions = yield* this.fromPromise(() =>
                this.deps.providers.getYoutubeCaptions({ userId, youtubeId }),
            )
            const relatedEntities: Related = []
            if (metadata.channel_id) {
                relatedEntities.push({
                    role: 'channel',
                    entity: {
                        type: 'youtubeChannel',
                        external_id: metadata.channel_id,
                        title: metadata.channel_title,
                    } as Entity,
                })
            }
            return {
                entity: {
                    ...metadata,
                    ...captions,
                    type,
                    url,
                    external_id: youtubeId,
                } as Entity,
                relatedEntities,
            }
        })
    }

    private fetchInstagram(
        url: string,
        shortcode: string,
    ): Effect.Effect<Fetched, unknown> {
        return Effect.gen({ self: this }, function* () {
            const post = yield* this.fromPromise(() =>
                this.deps.providers.getInstagramPostData({
                    sourceUrl: url,
                    shortcode,
                }),
            )
            const relatedEntities: Related = []
            const handle = post.author_handle?.trim()
            if (handle) {
                yield* this.related(relatedEntities, 'author', () =>
                    this.fromPromise(() =>
                        this.deps.providers.getInstagramProfileData({ handle }),
                    ),
                )
            }
            return { entity: post, relatedEntities }
        })
    }

    private fetchLinkedInPost(url: string): Effect.Effect<Fetched, unknown> {
        return Effect.gen({ self: this }, function* () {
            const relatedEntities: Related = []
            const main = yield* this.fromPromise(() =>
                this.deps.providers.getLinkedInPostSaveData(url),
            )
            const authorUrls = new Set<string>()
            const addAuthor = (post: Entity) => {
                const author = buildLinkedInProfileSaveEntity(
                    post as Parameters<
                        typeof buildLinkedInProfileSaveEntity
                    >[0],
                )
                if (author?.url) authorUrls.add(author.url)
            }
            addAuthor(main.entity)
            const seen = new Set([url, main.entity.url])
            let quotedUrl = main.quotedPostUrl ?? undefined
            while (quotedUrl && !seen.has(quotedUrl)) {
                seen.add(quotedUrl)
                const next = quotedUrl
                quotedUrl = undefined
                yield* this.related(relatedEntities, 'quoted-post', () =>
                    Effect.gen({ self: this }, function* () {
                        const quoted = yield* this.fromPromise(() =>
                            this.deps.providers.getLinkedInPostSaveData(next),
                        )
                        addAuthor(quoted.entity)
                        quotedUrl = quoted.quotedPostUrl ?? undefined
                        return quoted.entity
                    }),
                )
            }
            yield* Effect.forEach(
                [...authorUrls],
                (authorUrl) =>
                    this.related(relatedEntities, 'author', () =>
                        this.fromPromise(() =>
                            this.deps.providers.getLinkedInProfileSaveData(
                                authorUrl,
                            ),
                        ),
                    ),
                { concurrency: 'unbounded' },
            )
            return { entity: main.entity, relatedEntities }
        })
    }

    private fetchReddit(url: string): Effect.Effect<Fetched, unknown> {
        return Effect.gen({ self: this }, function* () {
            const post = yield* this.fromPromise(() =>
                this.deps.providers.fetchRedditPostByUrl(url),
            )
            const relatedEntities: Related = []
            const subredditName = post.entity.subreddit_name?.trim()
            if (subredditName) {
                yield* this.related(relatedEntities, 'subreddit', () =>
                    this.fromPromise(() =>
                        this.deps.providers.fetchRedditSubredditByName(
                            subredditName,
                        ),
                    ).pipe(Effect.map((subreddit) => subreddit.entity)),
                )
            }
            return { entity: post.entity, relatedEntities }
        })
    }

    private fetchRumble(url: string): Effect.Effect<Fetched, unknown> {
        return Effect.gen({ self: this }, function* () {
            const video = yield* this.fromPromise(() =>
                this.deps.providers.getRumbleVideoSaveData(url),
            )
            const relatedEntities: Related = []
            const channelUrl = video.author_url?.trim()
            if (channelUrl) {
                yield* this.related(relatedEntities, 'channel', () =>
                    this.fromPromise(() =>
                        this.deps.providers.fetchRumbleChannel(channelUrl),
                    ).pipe(Effect.map(toRumbleChannelEntity)),
                )
            }
            return { entity: video, relatedEntities }
        })
    }
}
