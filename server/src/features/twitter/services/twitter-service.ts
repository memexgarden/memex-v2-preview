import type { SaveContentProvider } from '@app/common/features/page-interactions/cloud-functions/types'
import { parseTwitterProfilePayload } from '../utils/parse-twitter-profile-payload'
import {
    normalizeTwttrApiTweetPayload,
    normalizeTwttrApiUserPayload,
} from './normalize-twttrapi-payload'

import type {
    TwitterAuthenticatedUserProfile,
    TwitterBroadcast,
    TwitterRemoteImageAsset,
    TwitterServiceInterface,
} from './types'

const RATE_LIMIT_RETRY_DELAY_MS = 2_000
const RATE_LIMIT_MAX_ATTEMPTS = 2
const TWITTER_RAPID_API_HOST = 'twttrapi.p.rapidapi.com'
// Public application identifier used by X's unauthenticated web player.
const X_GUEST_BEARER_TOKEN =
    'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA'
// X answers 404 to guest and broadcast requests without a browser User-Agent.
const X_BROWSER_USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36'
const TWITTER_IMAGE_FETCH_HEADERS = {
    Accept: 'image/webp,image/*,*/*;q=0.8',
    'User-Agent': X_BROWSER_USER_AGENT,
}

export class TwitterService implements TwitterServiceInterface {
    constructor(
        private config: {
            rapidApiKey?: string
            requestTimeoutMs?: number
        },
    ) {}

    private getRapidApiKey(): string {
        const apiKey = this.config.rapidApiKey?.trim()
        if (!apiKey) {
            throw new Error(
                'RAPIDAPI_KEY is required for RapidAPI X acquisition',
            )
        }
        return apiKey
    }

    private createRequestAbortController(): {
        signal: AbortSignal
        cleanup: () => void
        timeoutMs: number
    } {
        const controller = new AbortController()
        const timeoutMs = this.config.requestTimeoutMs ?? 15_000
        const timeoutHandle = setTimeout(() => {
            controller.abort(
                new Error(`Twitter API request timed out after ${timeoutMs}ms`),
            )
        }, timeoutMs)

        return {
            signal: controller.signal,
            cleanup: () => clearTimeout(timeoutHandle),
            timeoutMs,
        }
    }

    private async fetchTextWithRateLimitRetry(params: {
        url: string
        options: Omit<RequestInit, 'signal'>
        timeoutErrorMessage: (timeoutMs: number) => string
    }): Promise<{ response: Response; responseText: string }> {
        for (let attempt = 1; attempt <= RATE_LIMIT_MAX_ATTEMPTS; attempt++) {
            const requestAbortController = this.createRequestAbortController()
            try {
                const response = await fetch(params.url, {
                    ...params.options,
                    signal: requestAbortController.signal,
                })
                const responseText = await response.text()
                if (
                    response.status === 429 &&
                    attempt < RATE_LIMIT_MAX_ATTEMPTS
                ) {
                    await new Promise((resolve) =>
                        setTimeout(resolve, RATE_LIMIT_RETRY_DELAY_MS),
                    )
                    continue
                }
                return { response, responseText }
            } catch (error) {
                if (error instanceof Error && error.name === 'AbortError') {
                    throw new Error(
                        params.timeoutErrorMessage(
                            requestAbortController.timeoutMs,
                        ),
                    )
                }
                throw error
            } finally {
                requestAbortController.cleanup()
            }
        }
        throw new Error('Twitter RapidAPI request retry loop exhausted')
    }

    async fetchRemoteImageAsset(
        sourceUrl: string,
    ): Promise<TwitterRemoteImageAsset> {
        const response = await fetch(sourceUrl, {
            headers: TWITTER_IMAGE_FETCH_HEADERS,
        })
        if (!response.ok) {
            throw new Error(
                `Failed to fetch remote Twitter image asset (status ${response.status})`,
            )
        }

        return {
            bytes: new Uint8Array(await response.arrayBuffer()),
            contentType:
                response.headers.get('content-type')?.split(';')[0]?.trim() ||
                'application/octet-stream',
        }
    }

    async fetchBroadcast(broadcastId: string): Promise<TwitterBroadcast> {
        const request = async (
            path: string,
            guestToken?: string,
        ): Promise<Record<string, unknown>> => {
            const { response, responseText } =
                await this.fetchTextWithRateLimitRetry({
                    url: `https://api.x.com/1.1/${path}`,
                    options: {
                        method: guestToken ? 'GET' : 'POST',
                        headers: {
                            Authorization: `Bearer ${X_GUEST_BEARER_TOKEN}`,
                            'User-Agent': X_BROWSER_USER_AGENT,
                            ...(guestToken
                                ? { 'x-guest-token': guestToken }
                                : {}),
                        },
                    },
                    timeoutErrorMessage: (timeoutMs) =>
                        `X broadcast request timed out after ${timeoutMs}ms`,
                })
            if (!response.ok) {
                throw new Error(
                    `Failed to fetch X broadcast ${broadcastId} (status ${response.status})`,
                )
            }
            return JSON.parse(responseText)
        }

        const guest = await request('guest/activate.json')
        if (typeof guest.guest_token !== 'string' || !guest.guest_token) {
            throw new Error('X did not return a broadcast guest token')
        }
        const payload = await request(
            `broadcasts/show.json?ids=${encodeURIComponent(broadcastId)}`,
            guest.guest_token,
        )
        const broadcasts = payload.broadcasts as
            | Record<string, Record<string, unknown>>
            | undefined
        const broadcast = broadcasts?.[broadcastId]
        if (!broadcast || typeof broadcast.media_key !== 'string') {
            throw new Error(`X broadcast ${broadcastId} is unavailable`)
        }
        const stream = await request(
            `live_video_stream/status/${encodeURIComponent(broadcast.media_key)}`,
            guest.guest_token,
        )
        const source = stream.source as Record<string, unknown> | undefined
        const playbackUrl = source?.noRedirectPlaybackUrl ?? source?.location
        if (typeof playbackUrl !== 'string' || !playbackUrl) {
            throw new Error(`X broadcast ${broadcastId} has no playback URL`)
        }
        const startMs = Number(broadcast.start_ms)
        const endMs = Number(broadcast.end_ms)
        return {
            state: typeof broadcast.state === 'string' ? broadcast.state : '',
            availableForReplay: broadcast.available_for_replay === true,
            playbackUrl,
            ...(Number.isFinite(startMs) &&
            Number.isFinite(endMs) &&
            endMs > startMs
                ? { duration: (endMs - startMs) / 1000 }
                : {}),
        }
    }

    async fetchTweet(
        tweetId: string,
        params?: {
            bearerToken?: string
            provider?: SaveContentProvider
        },
    ): Promise<unknown> {
        if (params?.provider === 'rapidapi') {
            const url = `https://${TWITTER_RAPID_API_HOST}/get-tweet?tweet_id=${encodeURIComponent(
                tweetId,
            )}`
            const { response, responseText } =
                await this.fetchTextWithRateLimitRetry({
                    url,
                    options: {
                        method: 'GET',
                        headers: {
                            'x-rapidapi-key': this.getRapidApiKey(),
                            'x-rapidapi-host': TWITTER_RAPID_API_HOST,
                            'Content-Type': 'application/json',
                        },
                    },
                    timeoutErrorMessage: (timeoutMs) =>
                        `Twitter RapidAPI fetchTweet request timed out after ${timeoutMs}ms`,
                })
            if (!response.ok) {
                throw new Error(
                    `RapidAPI failed to fetch X post (status ${response.status}): ${responseText}`,
                )
            }
            return normalizeTwttrApiTweetPayload(JSON.parse(responseText))
        }
        throw new Error(
            `Twitter post acquisition for ${tweetId} must be supplied by the configured social-provider adapter`,
        )
    }

    async fetchUserProfileByUsername(
        username: string,
        params?: { provider?: SaveContentProvider },
    ): Promise<unknown> {
        if (params?.provider === 'rapidapi') {
            const url = `https://${TWITTER_RAPID_API_HOST}/get-user?username=${encodeURIComponent(
                username,
            )}`
            const { response, responseText } =
                await this.fetchTextWithRateLimitRetry({
                    url,
                    options: {
                        method: 'GET',
                        headers: {
                            'x-rapidapi-key': this.getRapidApiKey(),
                            'x-rapidapi-host': TWITTER_RAPID_API_HOST,
                            'Content-Type': 'application/json',
                        },
                    },
                    timeoutErrorMessage: (timeoutMs) =>
                        `Twitter RapidAPI profile request timed out after ${timeoutMs}ms`,
                })
            if (!response.ok) {
                throw new Error(
                    `RapidAPI failed to fetch X profile (status ${response.status}): ${responseText}`,
                )
            }
            return normalizeTwttrApiUserPayload(JSON.parse(responseText))
        }
        throw new Error(
            `Twitter profile acquisition for ${username} must be supplied by the configured social-provider adapter`,
        )
    }

    async resolveTcoUrl(url: string): Promise<string> {
        const parsedUrl = new URL(url)
        if (!['t.co', 'www.t.co'].includes(parsedUrl.hostname.toLowerCase())) {
            throw new Error('URL is not a t.co URL')
        }

        const requestAbortController = this.createRequestAbortController()

        try {
            const response = await fetch(parsedUrl.toString(), {
                method: 'GET',
                redirect: 'follow',
                signal: requestAbortController.signal,
            })

            return response.url || parsedUrl.toString()
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                throw new Error(
                    `Twitter resolveTcoUrl request timed out after ${requestAbortController.timeoutMs}ms`,
                )
            }
            throw error
        } finally {
            requestAbortController.cleanup()
        }
    }

    async fetchAuthenticatedUserProfile(_params: {
        accessToken: string
    }): Promise<TwitterAuthenticatedUserProfile> {
        throw new Error(
            'Authenticated Twitter profile acquisition must be supplied by the configured social-provider adapter',
        )
    }

    async fetchPublicXUserProfileByUsername(
        username: string,
        params?: { bearerToken?: string; provider?: SaveContentProvider },
    ): Promise<TwitterAuthenticatedUserProfile> {
        const normalizedUsername = username.trim().replace(/^@/, '')
        if (!normalizedUsername) {
            throw new Error('Missing X username')
        }

        if (params?.provider === 'rapidapi') {
            const parsed = parseTwitterProfilePayload(
                await this.fetchUserProfileByUsername(normalizedUsername, {
                    provider: 'rapidapi',
                }),
            )
            return {
                id: parsed.author_id,
                name: parsed.author_name,
                username: parsed.author_handle,
                description: parsed.description,
                bioLinks: parsed.bio_links,
                profileImageUrl:
                    parsed.media.find((entry) => entry.type === 'avatar')
                        ?.original_url ?? null,
                profileBannerUrl:
                    parsed.media.find((entry) => entry.type === 'banner')
                        ?.original_url ?? null,
            }
        }

        throw new Error(
            `Twitter profile acquisition for ${normalizedUsername} must be supplied by the configured social-provider adapter`,
        )
    }

    async fetchPublicXUserProfileByUserId(
        userId: string,
    ): Promise<TwitterAuthenticatedUserProfile> {
        const normalizedUserId = userId.trim()
        if (!normalizedUserId) {
            throw new Error('Missing X user ID')
        }

        throw new Error(
            `Twitter profile acquisition for ${normalizedUserId} must be supplied by the configured social-provider adapter`,
        )
    }
}
