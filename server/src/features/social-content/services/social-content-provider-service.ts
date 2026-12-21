import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type { MemexSocialOperation } from '@app/common/features/self-hosting/providers'
import { runBoundaryEffect } from '~/features/core/handlers/handler-effect'
import type { RumbleServiceInterface } from '~/features/rumble/types'
import type { ScraperServiceInterface } from '~/features/scrapers/types'
import type {
    YoutubeChannelServiceInterface,
    YoutubeChannelVideo,
    YoutubeChannelVideoPage,
    YoutubeTranscriptServiceInterface,
} from '~/features/youtube/types'
import {
    SocialContentProviderError,
    type SocialContentProviderConfig,
} from './provider-config'
import {
    asRecord,
    firstString,
    nextProviderCursor,
    normalizeJsonPayload,
    youtubeUrl,
} from './payload-helpers'
import { operationInput, memexProviderRequest } from './requests'
import { acquireThroughTape } from './provider-response-tape'
import { toRumbleVideoData, toRumbleChannelData } from './rumble-payload'
import {
    youtubeChannelInput,
    normalizeYoutubeChannel,
    normalizeYoutubeChannelSearch,
    normalizeYoutubeChannelVideos,
} from './youtube-channel-payload'
import {
    normalizeYoutubeAudio,
    normalizeYoutubeVideo,
    normalizeTranscript,
} from './youtube-transcript-payload'

import type {
    SocialContentProviderAcquireOptions,
    SocialContentProviderServiceInterface,
} from '../types'

function mapHttpError(
    response: Response,
    message: string,
): SocialContentProviderError {
    const retryAfter = Number(response.headers.get('retry-after') ?? '')
    const retryAfterSeconds =
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined
    const code: SocialContentProviderError['code'] =
        response.status === 401 || response.status === 403
            ? 'authentication_failed'
            : response.status === 404
              ? 'not_found'
              : response.status === 429
                ? 'rate_limited'
                : 'provider_unavailable'
    return new SocialContentProviderError({
        code,
        message,
        retryAfterSeconds,
    })
}

function unwrapProviderPayload(payload: unknown): unknown {
    const envelope = asRecord(payload)
    if (!envelope) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Social-content provider returned a non-object response',
        })
    }
    if (envelope.success === false) {
        throw new SocialContentProviderError({
            code: 'provider_unavailable',
            message:
                firstString(envelope, ['message', 'error.message', 'error']) ??
                'Social-content provider rejected the request',
        })
    }
    if (envelope.data != null) {
        const data = asRecord(envelope.data)
        return data && envelope.paging != null
            ? { ...data, paging: envelope.paging }
            : envelope.data
    }
    return envelope.result ?? envelope
}

export class SocialContentProviderService implements SocialContentProviderServiceInterface {
    constructor(private readonly config: SocialContentProviderConfig) {}

    fetchVideo: RumbleServiceInterface['fetchVideo'] = async (videoUrl) =>
        toRumbleVideoData(await this.acquire('rumble-video', { url: videoUrl }))

    fetchChannel: RumbleServiceInterface['fetchChannel'] = async (channelUrl) =>
        toRumbleChannelData(
            await this.acquire('rumble-channel', { url: channelUrl }),
        )

    private acquireChannelVideoPage = async (
        channelIdentifier: string,
        pageToken?: string,
    ): Promise<YoutubeChannelVideoPage> => {
        const payload = await this.acquire('youtube-channel-videos', {
            ...youtubeChannelInput(channelIdentifier),
            sort: 'newest',
            ...(pageToken ? { continuationToken: pageToken } : {}),
        })
        return {
            videos: normalizeYoutubeChannelVideos(payload),
            nextPageToken: nextProviderCursor(payload),
        }
    }

    searchChannels: YoutubeChannelServiceInterface['searchChannels'] = async (
        query,
    ) =>
        normalizeYoutubeChannelSearch(
            await this.acquire('youtube-channel-search', { query }),
        )

    fetchChannelInfo: YoutubeChannelServiceInterface['fetchChannelInfo'] =
        async (channelIdentifier) =>
            normalizeYoutubeChannel(
                await this.acquire(
                    'youtube-channel',
                    youtubeChannelInput(channelIdentifier),
                ),
            )

    fetchChannelVideoPage: NonNullable<
        YoutubeChannelServiceInterface['fetchChannelVideoPage']
    > = async (channelIdentifier, options = {}) =>
        this.acquireChannelVideoPage(channelIdentifier, options.pageToken)

    fetchChannelVideos: YoutubeChannelServiceInterface['fetchChannelVideos'] =
        async (channelIdentifier, options = {}) => {
            const videos: YoutubeChannelVideo[] = []
            const seenVideoIds = new Set<string>()
            const seenCursors = new Set<string>()
            let cursor: string | undefined
            let page = 0
            do {
                const result = await this.acquireChannelVideoPage(
                    channelIdentifier,
                    cursor,
                )
                let crossedPublishedAfter = false
                for (const video of result.videos) {
                    if (seenVideoIds.has(video.videoId)) continue
                    seenVideoIds.add(video.videoId)
                    if (
                        options.publishedAfter &&
                        video.publishedAt &&
                        Date.parse(video.publishedAt) <
                            Date.parse(options.publishedAfter)
                    ) {
                        crossedPublishedAfter = true
                        continue
                    }
                    videos.push(video)
                    if (options.limit && videos.length >= options.limit) {
                        return videos.slice(0, options.limit)
                    }
                }
                cursor = result.nextPageToken
                page += 1
                if (
                    crossedPublishedAfter ||
                    !cursor ||
                    seenCursors.has(cursor) ||
                    page >= 100
                ) {
                    break
                }
                seenCursors.add(cursor)
            } while (cursor)
            return videos
        }

    fetchVideoInfo: YoutubeTranscriptServiceInterface['fetchVideoInfo'] =
        async (videoId) =>
            normalizeYoutubeVideo(
                await this.acquire('youtube-video', {
                    url: youtubeUrl(videoId),
                }),
                videoId,
            )

    fetchTranscript: YoutubeTranscriptServiceInterface['fetchTranscript'] =
        async (videoId, language) =>
            normalizeTranscript(
                await this.acquire('youtube-transcript', {
                    url: youtubeUrl(videoId),
                    language,
                }),
            )

    fetchAudio: NonNullable<YoutubeTranscriptServiceInterface['fetchAudio']> =
        async (videoId) =>
            normalizeYoutubeAudio(
                await this.acquire('youtube-audio', {
                    url: youtubeUrl(videoId),
                }),
            )

    fetchJSON: ScraperServiceInterface['fetchJSON'] = async <T>(
        urlToScrape: string,
    ) =>
        normalizeJsonPayload<T>(
            await this.acquire('web-json', { url: urlToScrape }),
        )

    acquireEffect(
        operation: MemexSocialOperation,
        input: Record<string, string>,
        options?: SocialContentProviderAcquireOptions,
    ): Effect.Effect<unknown, unknown> {
        return acquireThroughTape(operation, input, () =>
            this.acquireLiveEffect(operation, input, options),
        )
    }

    acquire(
        operation: MemexSocialOperation,
        input: Record<string, string>,
        options?: SocialContentProviderAcquireOptions,
    ): Promise<unknown> {
        return runBoundaryEffect(this.acquireEffect(operation, input, options))
    }

    private acquireLiveEffect(
        operation: MemexSocialOperation,
        input: Record<string, string>,
        options?: SocialContentProviderAcquireOptions,
    ): Effect.Effect<unknown, SocialContentProviderError> {
        return Effect.gen({ self: this }, function* () {
            if (this.config.source === 'memex-garden') {
                return yield* Effect.fail(
                    new SocialContentProviderError({
                        code: 'not_configured',
                        message:
                            'This server gets social content from memex.garden only while it saves or fetches a URL. Connect a memex.garden account in the server settings, or set a social provider of its own.',
                    }),
                )
            }
            if (this.config.mode === 'disabled' || !this.config.apiKey) {
                return yield* Effect.fail(
                    new SocialContentProviderError({
                        code: 'not_configured',
                        message: 'Social-content acquisition is not configured',
                    }),
                )
            }
            if (!this.config.operations.includes(operation)) {
                return yield* Effect.fail(
                    new SocialContentProviderError({
                        code: 'unsupported_operation',
                        message: `The configured provider does not support ${operation}`,
                    }),
                )
            }

            return yield* Effect.acquireUseRelease(
                Effect.sync(() => {
                    const controller = new AbortController()
                    const timeout = setTimeout(
                        () => controller.abort(),
                        this.config.requestTimeoutMs,
                    )
                    return { controller, timeout }
                }),
                ({ controller }) =>
                    Effect.gen({ self: this }, function* () {
                        const response =
                            this.config.mode === 'socialcrawl'
                                ? yield* this.fetchSocialCrawl(
                                      operation,
                                      input,
                                      controller.signal,
                                  )
                                : yield* this.fetchMemex(
                                      operation,
                                      input,
                                      controller.signal,
                                      options,
                                  )
                        const body = yield* Effect.tryPromise({
                            try: () => response.text(),
                            catch: (error) => error,
                        })
                        if (!response.ok) {
                            return yield* Effect.fail(
                                mapHttpError(
                                    response,
                                    `Social-content provider failed ${operation} (${response.status}): ${body.slice(0, 300)}`,
                                ),
                            )
                        }

                        const parsed = yield* Effect.try({
                            try: () => JSON.parse(body),
                            catch: (error) =>
                                new SocialContentProviderError({
                                    code: 'invalid_response',
                                    message: `Social-content provider returned invalid JSON for ${operation}`,
                                    cause: error,
                                }),
                        })
                        return yield* Effect.try({
                            try: () => unwrapProviderPayload(parsed),
                            catch: (error) =>
                                error instanceof SocialContentProviderError
                                    ? error
                                    : new SocialContentProviderError({
                                          code: 'invalid_response',
                                          message: `Social-content provider returned invalid JSON for ${operation}`,
                                          cause: error,
                                      }),
                        })
                    }).pipe(
                        Effect.mapError((error) => {
                            if (error instanceof SocialContentProviderError) {
                                return error
                            }
                            if (
                                error instanceof Error &&
                                error.name === 'AbortError'
                            ) {
                                return new SocialContentProviderError({
                                    code: 'provider_unavailable',
                                    message: `Social-content provider timed out after ${this.config.requestTimeoutMs}ms`,
                                    cause: error,
                                })
                            }
                            return new SocialContentProviderError({
                                code: 'provider_unavailable',
                                message: `Social-content provider request failed for ${operation}`,
                                cause: error,
                            })
                        }),
                    ),
                ({ timeout }) => Effect.sync(() => clearTimeout(timeout)),
            )
        })
    }

    private fetchSocialCrawl(
        operation: MemexSocialOperation,
        input: Record<string, string>,
        signal: AbortSignal,
    ): Effect.Effect<Response, unknown> {
        return Effect.gen({ self: this }, function* () {
            const url = yield* Effect.try({
                try: () => {
                    const route = operationInput(operation, input)
                    const nextUrl = new URL(
                        route.path,
                        `${this.config.baseUrl}/`,
                    )
                    for (const [key, value] of Object.entries(route.query)) {
                        if (value) {
                            nextUrl.searchParams.set(key, value)
                        }
                    }
                    return nextUrl
                },
                catch: (error) => error,
            })
            return yield* Effect.tryPromise({
                try: (effectSignal) =>
                    fetch(url, {
                        headers: { 'x-api-key': this.config.apiKey },
                        signal: combineSignals(signal, effectSignal),
                    }),
                catch: (error) => error,
            })
        })
    }

    private fetchMemex(
        operation: MemexSocialOperation,
        input: Record<string, string>,
        signal: AbortSignal,
        options?: SocialContentProviderAcquireOptions,
    ): Effect.Effect<Response, unknown> {
        return Effect.gen({ self: this }, function* () {
            if (!this.config.baseUrl) {
                return yield* Effect.fail(
                    new SocialContentProviderError({
                        code: 'not_configured',
                        message: 'Memex social API URL is missing',
                    }),
                )
            }
            const prepared = yield* Effect.try({
                try: () => {
                    const request = memexProviderRequest(operation, input)
                    const requestBaseUrl = this.config.rapidApiHost
                        ? `https://${this.config.rapidApiHost}`
                        : this.config.baseUrl
                    const url = new URL(request.path, `${requestBaseUrl}/`)
                    for (const [key, value] of Object.entries(
                        request.query ?? {},
                    )) {
                        if (value) {
                            url.searchParams.set(key, value)
                        }
                    }
                    const headers: Record<string, string> = {
                        'idempotency-key': crypto.randomUUID(),
                    }
                    if (this.config.rapidApiHost) {
                        headers['x-rapidapi-key'] = this.config.apiKey
                        headers['x-rapidapi-host'] = this.config.rapidApiHost
                    } else {
                        headers.authorization = `Bearer ${this.config.apiKey}`
                    }
                    if (request.body) {
                        headers['content-type'] = 'application/json'
                    }
                    const upstreamBearerToken =
                        options?.upstreamBearerToken?.trim()
                    if (upstreamBearerToken) {
                        headers['x-upstream-bearer-token'] = upstreamBearerToken
                    }
                    return { url, request, headers }
                },
                catch: (error) => error,
            })
            return yield* Effect.tryPromise({
                try: (effectSignal) =>
                    fetch(prepared.url, {
                        method: prepared.request.method,
                        headers: prepared.headers,
                        ...(prepared.request.body
                            ? { body: JSON.stringify(prepared.request.body) }
                            : {}),
                        signal: combineSignals(signal, effectSignal),
                    }),
                catch: (error) => error,
            })
        })
    }
}
