import type {
    RedditFetchResponse,
    FetchRedditPostByUrlResult,
    FetchSubredditByNameResult,
    Reddit3PostResponse,
    Reddit3RateLimitInfo,
    Reddit60SubredditAboutResponse,
} from '../features/reddit/services'
import {
    mapSubredditAboutToEntity,
    mapReddit3PostToEntity,
    parseReddit3RateLimitInfo,
} from '../features/reddit/services'
import type {
    TranscriptSegment,
    YoutubeVideoInfo,
} from '@app/common/features/youtube/types'
import type { BackendServicesModules } from './types'
import { CryptoService } from '@app/common/services/crypto'
import { createRuntimeConfig } from '@app/common/services/runtime-config'
import { createBackendServices } from './index'
import { ProviderRuntimeService } from '../features/ai-runtime/services'
import type { BackendDatabaseClient } from '../types/database'
import type {
    OpenRouterChatOptions,
    SearchRewriteResult,
    OpenRouterServiceInterface,
    OpenRouterUsageMetadata,
} from '../features/open-router/services'
import type {
    YoutubeChannelInfo,
    YoutubeChannelVideo,
    YoutubeChannelVideosFetchOptions,
    YoutubeChannelServiceInterface,
    YoutubeTranscriptServiceInterface,
} from '../features/youtube/services'
import { YoutubeService } from '../features/youtube/services'
import type { TwitterServiceInterface } from '../features/twitter/services'
import { parseTwitterProfilePayload } from '../features/twitter/utils/parse-twitter-profile-payload'
import type { SocialServiceInterface } from '../features/social/types'
import { ImagesService } from '../features/images/services'
import { LinkedInService } from '../features/linkedIn/services'
import { extractLinkedInPostSaveDataFromHtml } from '../features/linkedIn/functions/get-linkedin-post-data'
import type { FacebookServiceInterface } from '../features/facebook/services'
import type { InstagramServiceInterface } from '../features/instagram/services'
import type { TiktokServiceInterface } from '../features/tiktok/types'
import type { RedditServiceInterface } from '../features/reddit/services'
import type {
    MediaTranscriptionServiceInterface,
    MediaTranscriptionTestModeOptions,
    MediaTranscriptionResponse,
} from '../features/media-transcription/services'
import type { XaiSpeechToTextServiceInterface } from '../features/xai/services'
import type { TwitterBotServiceInterface } from '../features/twitter-bot/services'
import {
    TestStripeService,
    type TestStripeServiceOptions,
} from './test-stripe-service'
export { TestStripeService, type TestStripeServiceOptions }
import type {
    RevenueCatCustomerState,
    RevenueCatServiceInterface,
} from '../features/entitlements/services/revenuecat'
import type { ScraperServiceInterface } from '../features/scrapers/types'
import type {
    BookMetadataPatch,
    BooksServiceInterface,
} from '../features/books/services'
import type { BookContentEntity } from '@app/common/features/page-interactions/types'
import type {
    AirtableServiceInterface,
    AirtableUser,
} from '../features/airtable/services'
import type {
    FeaturebaseContact,
    FeaturebaseServiceInterface,
} from '../features/featurebase/services'
import type { AssemblyAIServiceInterface } from '../features/assembly-ai/services'
import {
    TestSharingInviteService,
    type TestSharingInviteServiceOptions,
} from '../features/sharing/services/test'
import { TestPdfIngestionRunnerService } from '../features/pdf-ingestion/services/test'
import { TestAutoTaggingBackfillRunnerService } from '../features/auto-tagging/services/test'
import {
    TestMediaTranscriptionRunnerService,
    TestSaveContentBulkImportRunnerService,
} from '../features/page-interactions/services/test'
import { extractTwitterVideoMediaEntries } from '@app/common/features/twitter/utils/media'
import { loadTweetVideoTranscriptFixture } from '../features/twitter/testing/fixtures'
import { parseTweetPayload } from '../features/twitter/utils/parse-tweet-payload'
import { loadTiktokFixture } from '../features/tiktok/testing/fixtures'
import { loadRedditFixture } from '../features/reddit/testing/fixtures'
import {
    loadFacebookPostFixture,
    loadFacebookReelFixture,
    loadFacebookTomBilyeuPostFixture,
} from '@app/common/features/testing/facebook-fixtures'

const ZERO_USAGE: OpenRouterUsageMetadata = {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    total_cost: 0,
}

const ONE_PIXEL_GIF_DATA_URL =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
const DEFAULT_TIKTOK_SUBTITLE_DATA_URL = `data:text/vtt;base64,${Buffer.from(
    'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nTest TikTok subtitle\n',
).toString('base64')}`
const DEFAULT_REDDIT_RATE_LIMIT_HEADERS = {
    'x-ratelimit-requests-limit': '100',
    'x-ratelimit-requests-remaining': '42',
    'x-ratelimit-requests-reset': '450145',
}
const DEFAULT_TWEET_CREATED_AT = 'Mon Sep 24 03:35:21 +0000 2012'
const ONE_PIXEL_PNG_BYTES = Uint8Array.from(
    Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO3Z4wAAAABJRU5ErkJggg==',
        'base64',
    ),
)

export type TestYoutubeTranscriptServiceOptions = {
    transcriptsByVideoId?: Record<string, TranscriptSegment[]>
    videoInfoById?: Record<string, YoutubeVideoInfo>
    fetchTranscript?: (
        videoId: string,
        language: string,
    ) => Promise<TranscriptSegment[]>
    fetchVideoInfo?: (videoId: string) => Promise<YoutubeVideoInfo>
}

export type TestYoutubeChannelServiceOptions = {
    channelInfoById?: Record<string, YoutubeChannelInfo>
    channelVideosById?: Record<string, YoutubeChannelVideo[]>
    searchChannels?: (query: string) => Promise<YoutubeChannelInfo[]>
    fetchChannelInfo?: (channelId: string) => Promise<YoutubeChannelInfo>
    fetchChannelVideos?: (
        channelId: string,
        options?: YoutubeChannelVideosFetchOptions,
    ) => Promise<YoutubeChannelVideo[]>
    fetchChannelVideoPage?: YoutubeChannelServiceInterface['fetchChannelVideoPage']
}

export type TestTwitterServiceOptions = {
    tweetsById?: Record<string, unknown>
    profilesByUsername?: Record<string, unknown>
    authenticatedUserProfile?: Awaited<
        ReturnType<TwitterServiceInterface['fetchAuthenticatedUserProfile']>
    >
    strictUnexpectedCalls?: boolean
    fetchTweet?: (tweetId: string) => Promise<unknown>
    fetchBroadcast?: TwitterServiceInterface['fetchBroadcast']
    fetchUserProfileByUsername?: (username: string) => Promise<unknown>
    resolveTcoUrl?: TwitterServiceInterface['resolveTcoUrl']
    fetchPublicXUserProfileByUsername?: TwitterServiceInterface['fetchPublicXUserProfileByUsername']
    fetchPublicXUserProfileByUserId?: TwitterServiceInterface['fetchPublicXUserProfileByUserId']
    fetchAuthenticatedUserProfile?: TwitterServiceInterface['fetchAuthenticatedUserProfile']
}

export type TestTiktokServiceOptions = {
    postsById?: Record<string, unknown>
    fetchPostDetail?: (videoId: string) => Promise<unknown>
}

export type TestRedditServiceOptions = {
    postsByUrl?: Record<string, FetchRedditPostByUrlResult>
    postsByPermalink?: Record<string, RedditFetchResponse>
    subredditsByName?: Record<string, FetchSubredditByNameResult>
    shareUrlRedirects?: Record<string, string>
    fetchPostByUrl?: (url: string) => Promise<FetchRedditPostByUrlResult>
    fetchRedditPost?: (permalink: string) => Promise<RedditFetchResponse>
    fetchSubredditByName?: (name: string) => Promise<FetchSubredditByNameResult>
    resolveShareUrl?: (url: string) => Promise<string>
}

export type TestFacebookServiceOptions = {
    postsByUrl?: Record<string, unknown>
    fetchPost?: (url: string) => Promise<unknown>
    remoteAssetsByUrl?: Record<
        string,
        { bytes: Uint8Array; contentType: string }
    >
    fetchRemoteAsset?: (
        sourceUrl: string,
    ) => Promise<{ bytes: Uint8Array; contentType: string }>
}

export type TestInstagramServiceOptions = {
    payloadsByUrl?: Record<string, unknown>
    profilePayloadsByUsername?: Record<string, unknown>
    fetchContent?: (url: string) => Promise<unknown>
    fetchProfile?: (username: string) => Promise<unknown>
    remoteAssetsByUrl?: Record<
        string,
        { bytes: Uint8Array; contentType: string }
    >
    fetchRemoteAsset?: (
        sourceUrl: string,
    ) => Promise<{ bytes: Uint8Array; contentType: string }>
}

export type TestBackendServiceOverrides = {
    openRouter?: TestOpenRouterServiceOptions
    youtubeTranscripts?: TestYoutubeTranscriptServiceOptions
    youtubeChannels?: TestYoutubeChannelServiceOptions
    twitter?: TestTwitterServiceOptions
    facebook?: TestFacebookServiceOptions
    instagram?: TestInstagramServiceOptions
    tiktok?: TestTiktokServiceOptions
    reddit?: TestRedditServiceOptions
    scrapers?: TestScraperServiceOptions
    airtable?: TestAirtableServiceOptions
    featurebase?: TestFeaturebaseServiceOptions
    assemblyAI?: TestAssemblyAIServiceOptions
    mediaTranscription?: TestMediaTranscriptionServiceOptions
    xaiSpeechToText?: TestXaiSpeechToTextServiceOptions
    twitterBot?: TestTwitterBotServiceOptions
    stripe?: TestStripeServiceOptions
    revenueCat?: TestRevenueCatServiceOptions
    sharingInvites?: TestSharingInviteServiceOptions
    pdfIngestionRunner?: TestPdfIngestionRunnerService
    autoTaggingBackfillRunner?: TestAutoTaggingBackfillRunnerService
    saveContentBulkImportRunner?: TestSaveContentBulkImportRunnerService
    mediaTranscriptionRunner?: TestMediaTranscriptionRunnerService
    books?: TestBooksServiceOptions
}

export type TestBooksServiceOptions = {
    enrichBook?: (
        entity: Partial<BookContentEntity>,
    ) => Promise<BookMetadataPatch> | BookMetadataPatch
}

export class TestBooksService implements BooksServiceInterface {
    constructor(private readonly options: TestBooksServiceOptions = {}) {}

    async fetchBookCover(
        _sourceUrl: string,
    ): Promise<Awaited<ReturnType<BooksServiceInterface['fetchBookCover']>>> {
        return {
            bytes: ONE_PIXEL_PNG_BYTES,
            contentType: 'image/png',
        }
    }

    async searchOpenLibrary(
        _params: Parameters<BooksServiceInterface['searchOpenLibrary']>[0],
    ): Promise<
        Awaited<ReturnType<BooksServiceInterface['searchOpenLibrary']>>
    > {
        return []
    }

    async searchOpenLibraryAuthors(
        _params: Parameters<
            BooksServiceInterface['searchOpenLibraryAuthors']
        >[0],
    ): Promise<
        Awaited<ReturnType<BooksServiceInterface['searchOpenLibraryAuthors']>>
    > {
        return []
    }

    async enrichBook(
        entity: Partial<BookContentEntity>,
    ): Promise<BookMetadataPatch> {
        return this.options.enrichBook?.(entity) ?? {}
    }
}

export type TestMediaTranscriptionServiceOptions = {
    transcriptionsByUrl?: Record<string, MediaTranscriptionResponse>
    transcriptionErrorsByUrl?: Record<string, string>
    strictUnexpectedCalls?: boolean
    transcribeMediaUrl?: (
        url: string,
        options?: Parameters<
            MediaTranscriptionServiceInterface['transcribeMediaUrl']
        >[1],
    ) => Promise<MediaTranscriptionResponse>
    transcribeMediaBytes?: (
        media: Parameters<
            MediaTranscriptionServiceInterface['transcribeMediaBytes']
        >[0],
        options?: Parameters<
            MediaTranscriptionServiceInterface['transcribeMediaBytes']
        >[1],
    ) => Promise<MediaTranscriptionResponse>
}

export type TestXaiSpeechToTextServiceOptions = {
    transcriptionsByUrl?: Record<string, MediaTranscriptionResponse>
    transcriptionErrorsByUrl?: Record<string, string>
    strictUnexpectedCalls?: boolean
    transcribeMediaUrl?: (
        url: string,
        options?: {
            testMode?: MediaTranscriptionTestModeOptions
            speakerId?: boolean
            language?: string
            chunkDurationSeconds?: number
            chunkConcurrency?: number
            sampleSeconds?: number
            minSpeakerSeconds?: number
            minSpeakerRatio?: number
            reconciliationThreshold?: number
        },
    ) => Promise<MediaTranscriptionResponse>
}

export type TestRevenueCatServiceOptions = {
    customerStateByUserId?: Record<string, RevenueCatCustomerState>
    getCustomerState?: (appUserId: string) => Promise<RevenueCatCustomerState>
}

export type TestScraperServiceOptions = {
    jsonByUrl?: Record<string, unknown>
    fetchJSON?: <T>(urlToScrape: string) => Promise<T>
}

export type TestAirtableServiceOptions = {
    usersByEmail?: Record<string, AirtableUser>
    createOrUpdateUser?: (user: AirtableUser) => Promise<void>
}

export type TestFeaturebaseServiceOptions = {
    upsertContact?: (contact: FeaturebaseContact) => Promise<void>
}

export type TestAssemblyAIServiceOptions = {
    transcriptsByAudioUrl?: Record<
        string,
        {
            transcript: Array<{
                offset: string
                text: string
                duration: number
            }>
            transcriptText: string
        }
    >
    transcribeAudioFile?: (audioUrl: string) => Promise<{
        transcript: Array<{
            offset: string
            text: string
            duration: number
        }>
        transcriptText: string
    }>
    transcribeAudioBuffer?: (audioBuffer: Buffer) => Promise<{
        transcript: Array<{
            offset: string
            text: string
            duration: number
        }>
        transcriptText: string
    }>
    getTranscriptStatus?: (transcriptId: string) => Promise<unknown>
}

export type TestTwitterBotServiceOptions = {
    createPost?: (params: {
        text: string
        inReplyToTweetId?: string
    }) => Promise<{ id: string }>
    verifyWebhookSignature?: (
        rawBody: string,
        signatureHeader: string | null,
    ) => boolean
    getWebhookCrcResponseToken?: (crcToken: string) => string
}

export type TestOpenRouterServiceOptions = {
    chatResponse?:
        | TestOpenRouterChatResponse
        | ((
              options: OpenRouterChatOptions,
          ) => MaybePromise<TestOpenRouterChatResponse>)
    embeddingsByInput?: Record<string, number[]>
    evaluateChatSearchNeedByQuestion?: Record<
        string,
        { action: 'reuse-existing' | 'search'; rationale?: string }
    >
    planChatSearchQueriesByInput?: Record<string, string[]>
    translateQueryByInput?: Record<string, string>
    throwOnUnexpectedEmbeddingInput?: boolean
}

type MaybePromise<T> = T | Promise<T>

type TestOpenRouterChatResponse = {
    content: string
    usage?: OpenRouterUsageMetadata
    reasoning?: boolean
}

type TestOpenRouterStreamResponse =
    | AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown>
    | AsyncIterable<string>

type TestOpenRouterMockResponseMap = {
    chat:
        | TestOpenRouterChatResponse
        | ((
              options: OpenRouterChatOptions,
          ) => MaybePromise<TestOpenRouterChatResponse>)
    streamChat:
        | TestOpenRouterStreamResponse
        | ((
              options: OpenRouterChatOptions,
          ) => MaybePromise<TestOpenRouterStreamResponse>)
    generateEmbedding: number[] | ((text: string) => MaybePromise<number[]>)
    generateEmbeddings:
        | number[][]
        | ((texts: string[]) => MaybePromise<number[][]>)
    generateImageEmbedding:
        | number[]
        | ((imageUrl: string) => MaybePromise<number[]>)
    evaluateChatSearchNeed:
        | { action: 'reuse-existing' | 'search'; rationale?: string }
        | ((input: {
              question: string
              recentMessages: Array<{ role: string; content: string }>
              existingReferenceCount: number
          }) => MaybePromise<{
              action: 'reuse-existing' | 'search'
              rationale?: string
          }>)
    planChatSearchQueries:
        | string[]
        | ((query: string) => MaybePromise<string[]>)
    translateQuery: string | ((query: string) => MaybePromise<string>)
    rewriteSearchQuery:
        | SearchRewriteResult
        | ((query: string) => MaybePromise<SearchRewriteResult>)
}

type TestOpenRouterMockMethodName = keyof TestOpenRouterMockResponseMap
type TestOpenRouterMockArgsMap = {
    chat: [options: OpenRouterChatOptions]
    streamChat: [options: OpenRouterChatOptions]
    generateEmbedding: [text: string]
    generateEmbeddings: [texts: string[]]
    generateImageEmbedding: [imageUrl: string]
    evaluateChatSearchNeed: [
        input: {
            question: string
            recentMessages: Array<{ role: string; content: string }>
            existingReferenceCount: number
        },
    ]
    planChatSearchQueries: [query: string]
    translateQuery: [query: string]
    rewriteSearchQuery: [query: string]
}

type TestOpenRouterMockResultMap = {
    chat: TestOpenRouterChatResponse
    streamChat: TestOpenRouterStreamResponse
    generateEmbedding: number[]
    generateEmbeddings: number[][]
    generateImageEmbedding: number[]
    evaluateChatSearchNeed: {
        action: 'reuse-existing' | 'search'
        rationale?: string
    }
    planChatSearchQueries: string[]
    translateQuery: string
    rewriteSearchQuery: SearchRewriteResult
}

type TestOpenRouterMockHandlerMap = {
    [MethodName in TestOpenRouterMockMethodName]: (
        ...args: TestOpenRouterMockArgsMap[MethodName]
    ) => Promise<TestOpenRouterMockResultMap[MethodName]>
}

type TestOpenRouterMockHandler =
    TestOpenRouterMockHandlerMap[TestOpenRouterMockMethodName]

function createDeterministicEmbedding(text: string): number[] {
    const normalized = text.trim()
    return Array.from({ length: 1536 }, (_unused, index) => {
        const code =
            normalized.charCodeAt(index % Math.max(normalized.length, 1)) || 0
        return ((code % 255) / 255) * 2 - 1
    })
}

function normalizeLocalChatText(text: string, maxLength: number): string {
    return text.replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

function extractLocalSummaryInput(prompt: string): string | null {
    const summaryMarker = 'Text:\n'
    const discoveryMarker = 'Summary to condense:\n'

    if (prompt.includes(summaryMarker)) {
        return prompt.split(summaryMarker).pop()?.trim() ?? null
    }
    if (prompt.includes(discoveryMarker)) {
        return prompt.split(discoveryMarker).pop()?.trim() ?? null
    }
    return null
}

function extractStructuredTranscriptWindows(
    prompt: string,
): Array<{ offset: number; text: string }> {
    return prompt
        .split('\n')
        .map((line) => {
            const match = line.match(/^\[(\d+)]\s+(.+)$/)
            if (!match) {
                return null
            }

            return {
                offset: Number.parseInt(match[1], 10),
                text: normalizeLocalChatText(match[2], 240),
            }
        })
        .filter(
            (entry): entry is { offset: number; text: string } =>
                entry != null && Number.isFinite(entry.offset) && !!entry.text,
        )
}

function extractStructuredSummaryLanguage(prompt: string): string {
    const match = prompt.match(/Keep the output in ([^.]+)\./)
    return normalizeLocalChatText(match?.[1] ?? 'en', 32).toLowerCase()
}

function buildLocalStructuredCandidateResponse(
    prompt: string,
): TestOpenRouterChatResponse {
    const windows = extractStructuredTranscriptWindows(prompt)
    const primaryWindow = windows[0] ?? {
        offset: 0,
        text: 'Local transcript summary point.',
    }

    return {
        content: JSON.stringify({
            candidates: [
                {
                    text: `A notable idea from the transcript is that ${primaryWindow.text}`,
                    signal_tags: ['novel', 'practical'],
                    sources: [primaryWindow.offset],
                    evidence_fragments: [
                        {
                            text: primaryWindow.text,
                            sources: [primaryWindow.offset],
                        },
                    ],
                    interestingness_reason:
                        'The point is grounded in the transcript and useful for a summary reply.',
                },
            ],
        }),
        usage: ZERO_USAGE,
    }
}

type LocalStructuredSummaryCandidate = {
    text?: unknown
    signal_tags?: unknown
    sources?: unknown
    evidence_fragments?: unknown
}

function buildLocalStructuredSummaryResponse(
    systemPrompt: string,
    userPrompt: string,
): TestOpenRouterChatResponse {
    const candidatesJson = userPrompt.split('Extracted candidates:').pop()
    let firstCandidate: LocalStructuredSummaryCandidate | null = null

    if (candidatesJson) {
        try {
            const parsed = JSON.parse(candidatesJson.trim()) as unknown
            firstCandidate =
                Array.isArray(parsed) &&
                parsed[0] &&
                typeof parsed[0] === 'object' &&
                !Array.isArray(parsed[0])
                    ? (parsed[0] as LocalStructuredSummaryCandidate)
                    : null
        } catch {
            firstCandidate = null
        }
    }

    const text =
        typeof firstCandidate?.text === 'string' &&
        firstCandidate.text.trim().length > 0
            ? normalizeLocalChatText(firstCandidate.text, 400)
            : 'The transcript contains a noteworthy grounded idea.'
    const sources =
        Array.isArray(firstCandidate?.sources) &&
        typeof firstCandidate.sources[0] === 'number'
            ? [firstCandidate.sources[0]]
            : [0]
    const evidenceFragments =
        Array.isArray(firstCandidate?.evidence_fragments) &&
        firstCandidate.evidence_fragments.length > 0
            ? firstCandidate.evidence_fragments
            : [
                  {
                      text,
                      sources,
                  },
              ]

    return {
        content: JSON.stringify({
            version: 1,
            generated_at: 123,
            source_language: extractStructuredSummaryLanguage(systemPrompt),
            overview: `${text} This overview is intentionally longer than one sentence so tests exercise the prose summary path. It preserves the key transcript idea before listing timestamped points.`,
            interesting_points: [
                {
                    text,
                    signal_tags: Array.isArray(firstCandidate?.signal_tags)
                        ? firstCandidate.signal_tags
                        : ['novel'],
                    sources,
                    evidence_fragments: evidenceFragments,
                },
            ],
            practical_takeaways: [],
            supporting_context: [],
        }),
        usage: ZERO_USAGE,
    }
}

function buildLocalSpeakerIdentificationResponse(
    systemPrompt: string,
): TestOpenRouterChatResponse | null {
    if (systemPrompt.includes('Extract likely conversation participants')) {
        return {
            content: JSON.stringify({ participants: [] }),
            usage: ZERO_USAGE,
        }
    }

    if (systemPrompt.includes('Map diarized transcript speakers')) {
        return {
            content: JSON.stringify({ speakers: {} }),
            usage: ZERO_USAGE,
        }
    }

    return null
}

export class TestOpenRouterService implements OpenRouterServiceInterface {
    public readonly chatCalls: OpenRouterChatOptions[] = []
    public readonly embeddingInputs: string[] = []
    public readonly imageEmbeddingInputs: string[] = []
    public readonly translateQueryInputs: string[] = []
    private readonly defaultMockResponses = new Map<
        TestOpenRouterMockMethodName,
        TestOpenRouterMockHandler
    >()
    private readonly mockResponses = new Map<
        TestOpenRouterMockMethodName,
        TestOpenRouterMockHandler
    >()

    constructor(private options: TestOpenRouterServiceOptions = {}) {
        if (this.options.chatResponse) {
            this.setResponseHandler(
                this.defaultMockResponses,
                'chat',
                this.options.chatResponse,
            )
        }

        if (
            this.options.embeddingsByInput ||
            this.options.throwOnUnexpectedEmbeddingInput
        ) {
            this.setResponseHandler(
                this.defaultMockResponses,
                'generateEmbedding',
                async (text: string) => {
                    const configuredEmbedding =
                        this.options.embeddingsByInput?.[text]
                    if (configuredEmbedding) {
                        return configuredEmbedding
                    }
                    if (this.options.throwOnUnexpectedEmbeddingInput) {
                        throw new Error(
                            `Unexpected embedding input: ${text.slice(0, 120)}`,
                        )
                    }
                    return createDeterministicEmbedding(text)
                },
            )
        }

        if (this.options.translateQueryByInput) {
            this.setResponseHandler(
                this.defaultMockResponses,
                'translateQuery',
                async (query: string) =>
                    this.options.translateQueryByInput?.[query] ?? query,
            )
        }

        if (this.options.evaluateChatSearchNeedByQuestion) {
            this.setResponseHandler(
                this.defaultMockResponses,
                'evaluateChatSearchNeed',
                async (input) =>
                    this.options.evaluateChatSearchNeedByQuestion?.[
                        input.question
                    ] ?? {
                        action:
                            input.existingReferenceCount > 0
                                ? 'reuse-existing'
                                : 'search',
                    },
            )
        }

        if (this.options.planChatSearchQueriesByInput) {
            this.setResponseHandler(
                this.defaultMockResponses,
                'planChatSearchQueries',
                async (query: string) =>
                    this.options.planChatSearchQueriesByInput?.[query] ?? [
                        query,
                    ],
            )
        }
    }

    private setResponseHandler<MethodName extends TestOpenRouterMockMethodName>(
        target: Map<TestOpenRouterMockMethodName, TestOpenRouterMockHandler>,
        methodName: MethodName,
        response: TestOpenRouterMockResponseMap[MethodName],
    ): void {
        if (typeof response === 'function') {
            target.set(
                methodName,
                response as TestOpenRouterMockHandlerMap[MethodName],
            )
            return
        }

        target.set(
            methodName,
            (async () => response) as TestOpenRouterMockHandlerMap[MethodName],
        )
    }

    private getResponseHandler<MethodName extends TestOpenRouterMockMethodName>(
        methodName: MethodName,
    ): TestOpenRouterMockHandlerMap[MethodName] | null {
        return (this.mockResponses.get(methodName) ??
            this.defaultMockResponses.get(methodName) ??
            null) as TestOpenRouterMockHandlerMap[MethodName] | null
    }

    setMockResponse<MethodName extends TestOpenRouterMockMethodName>(
        methodName: MethodName,
        response: TestOpenRouterMockResponseMap[MethodName],
    ): void {
        this.setResponseHandler(this.mockResponses, methodName, response)
    }

    clearMockResponse(methodName: TestOpenRouterMockMethodName): void {
        this.mockResponses.delete(methodName)
    }

    clearAllMocks(): void {
        this.mockResponses.clear()
    }

    hasApiKey(): boolean {
        return false
    }

    async supportsChat() {
        return true
    }

    supportsEmbeddings = async () => true

    async listModels() {
        return []
    }

    async chat(
        options: OpenRouterChatOptions,
    ): Promise<TestOpenRouterChatResponse> {
        this.chatCalls.push(options)

        const userPrompt = options.messages
            .filter((message) => message.role === 'user')
            .map((message) =>
                typeof message.content === 'string' ? message.content : '',
            )
            .join('\n')
        const systemPrompt = options.messages
            .filter((message) => message.role === 'system')
            .map((message) =>
                typeof message.content === 'string' ? message.content : '',
            )
            .join('\n')

        const explicitMockResponse = this.mockResponses.get('chat') as
            | TestOpenRouterMockHandlerMap['chat']
            | undefined
        if (explicitMockResponse) {
            return explicitMockResponse(options)
        }

        if (userPrompt.includes('Transcript window batch')) {
            return buildLocalStructuredCandidateResponse(userPrompt)
        }
        if (userPrompt.includes('Extracted candidates:')) {
            return buildLocalStructuredSummaryResponse(systemPrompt, userPrompt)
        }
        const speakerIdentificationResponse =
            buildLocalSpeakerIdentificationResponse(systemPrompt)
        if (speakerIdentificationResponse) {
            return speakerIdentificationResponse
        }

        const defaultMockResponse = this.defaultMockResponses.get('chat') as
            | TestOpenRouterMockHandlerMap['chat']
            | undefined
        if (defaultMockResponse) {
            return defaultMockResponse(options)
        }

        const summaryInput = extractLocalSummaryInput(userPrompt)
        if (summaryInput) {
            const maxLength = userPrompt.includes('Summary to condense:\n')
                ? 500
                : 1200
            return {
                content: normalizeLocalChatText(summaryInput, maxLength),
                usage: ZERO_USAGE,
            }
        }

        throw new Error(
            'Test OpenRouter service has no configured mock response for chat()',
        )
    }

    streamChat(options: OpenRouterChatOptions) {
        const mockResponse = this.getResponseHandler('streamChat')
        if (mockResponse) {
            return (async function* () {
                const response = await mockResponse(options)
                if (
                    response &&
                    typeof response === 'object' &&
                    'next' in response &&
                    typeof response.next === 'function'
                ) {
                    return yield* response as AsyncGenerator<
                        string,
                        OpenRouterUsageMetadata | undefined,
                        unknown
                    >
                }

                if (
                    response &&
                    typeof response === 'object' &&
                    Symbol.asyncIterator in response
                ) {
                    for await (const chunk of response as AsyncIterable<string>) {
                        yield chunk
                    }
                    return undefined
                }

                return undefined
            })()
        }

        const SHOULD_NEVER_YIELD = process.env.NODE_ENV === '__never__'
        return (async function* () {
            if (SHOULD_NEVER_YIELD) {
                yield ''
            }
            throw new Error(
                'Test OpenRouter service has no configured mock response for streamChat()',
            )
        })()
    }

    async openChatStream(options: OpenRouterChatOptions) {
        return this.streamChat(options)
    }

    async generateEmbedding(text: string): Promise<number[]> {
        this.embeddingInputs.push(text)

        const mockResponse = this.getResponseHandler('generateEmbedding')
        if (mockResponse) {
            return mockResponse(text)
        }
        return createDeterministicEmbedding(text)
    }

    async generateEmbeddings(texts: string[]): Promise<number[][]> {
        const mockResponse = this.getResponseHandler('generateEmbeddings')
        if (mockResponse) {
            this.embeddingInputs.push(...texts)
            return mockResponse(texts)
        }

        return Promise.all(texts.map((text) => this.generateEmbedding(text)))
    }

    async generateImageEmbedding(imageUrl: string): Promise<number[]> {
        this.imageEmbeddingInputs.push(imageUrl)

        const mockResponse = this.getResponseHandler('generateImageEmbedding')
        if (mockResponse) {
            return mockResponse(imageUrl)
        }
        return createDeterministicEmbedding(imageUrl)
    }

    async evaluateChatSearchNeed(input: {
        question: string
        recentMessages: Array<{ role: string; content: string }>
        existingReferenceCount: number
    }): Promise<{ action: 'reuse-existing' | 'search'; rationale?: string }> {
        const mockResponse = this.getResponseHandler('evaluateChatSearchNeed')
        if (mockResponse) {
            return mockResponse(input)
        }

        return {
            action:
                input.existingReferenceCount > 0 ? 'reuse-existing' : 'search',
        }
    }

    async planChatSearchQueries(query: string): Promise<string[]> {
        const mockResponse = this.getResponseHandler('planChatSearchQueries')
        if (mockResponse) {
            return mockResponse(query)
        }

        return [await this.translateQuery(query)]
    }

    async rewriteSearchQuery(query: string): Promise<SearchRewriteResult> {
        const mockResponse = this.getResponseHandler('rewriteSearchQuery')
        if (mockResponse) {
            return mockResponse(query)
        }

        return {
            embeddingQuery: await this.translateQuery(query),
            detectedContentTypes: [],
        }
    }

    async translateQuery(query: string): Promise<string> {
        this.translateQueryInputs.push(query)

        const mockResponse = this.getResponseHandler('translateQuery')
        if (mockResponse) {
            return mockResponse(query)
        }

        return query
    }

    clearRecordedCalls(): void {
        this.chatCalls.length = 0
        this.embeddingInputs.length = 0
        this.imageEmbeddingInputs.length = 0
        this.translateQueryInputs.length = 0
    }
}

export function createFallbackTestOpenRouterService(
    options: TestOpenRouterServiceOptions = {},
): OpenRouterServiceInterface {
    return new TestOpenRouterService(options)
}

function buildDefaultYoutubeTranscript(
    videoId: string,
    language: string,
): TranscriptSegment[] {
    return [
        {
            text: `Test transcript for ${videoId} (${language})`,
            start: 0,
            offset: 0,
            duration: 2,
        },
    ]
}

function buildDefaultYoutubeVideoInfo(videoId: string): YoutubeVideoInfo {
    return {
        id: videoId,
        title: `Test YouTube video ${videoId}`,
        length_seconds: '120',
        channel_title: `Test channel ${videoId}`,
        channel_id: `channel-${videoId}`,
        description: `Test description for ${videoId}`,
        publish_date: '2024-01-01',
        thumbnail_url: ONE_PIXEL_GIF_DATA_URL,
        video_url: `https://cdn.example.com/youtube/${videoId}.mp4`,
        audio_url: `https://cdn.example.com/youtube/${videoId}.mp3`,
    }
}

export class TestYoutubeTranscriptService implements YoutubeTranscriptServiceInterface {
    private transcriptsByVideoId = new Map<string, TranscriptSegment[]>()
    private videoInfoById = new Map<string, YoutubeVideoInfo>()

    constructor(private options: TestYoutubeTranscriptServiceOptions = {}) {
        for (const [videoId, transcript] of Object.entries(
            options.transcriptsByVideoId ?? {},
        )) {
            this.transcriptsByVideoId.set(videoId, transcript)
        }
        for (const [videoId, videoInfo] of Object.entries(
            options.videoInfoById ?? {},
        )) {
            this.videoInfoById.set(videoId, videoInfo)
        }
    }

    setTranscript(params: {
        videoId: string
        transcript: TranscriptSegment[]
    }) {
        this.transcriptsByVideoId.set(params.videoId, params.transcript)
    }

    setVideoInfo(params: { videoId: string; videoInfo: YoutubeVideoInfo }) {
        this.videoInfoById.set(params.videoId, params.videoInfo)
    }

    async fetchTranscript(
        videoId: string,
        language: string,
    ): Promise<TranscriptSegment[]> {
        if (this.options.fetchTranscript) {
            return this.options.fetchTranscript(videoId, language)
        }

        return (
            this.transcriptsByVideoId.get(videoId) ??
            buildDefaultYoutubeTranscript(videoId, language)
        )
    }

    async fetchVideoInfo(videoId: string): Promise<YoutubeVideoInfo> {
        if (this.options.fetchVideoInfo) {
            return this.options.fetchVideoInfo(videoId)
        }

        return (
            this.videoInfoById.get(videoId) ??
            buildDefaultYoutubeVideoInfo(videoId)
        )
    }
}

function buildDefaultYoutubeChannelInfo(channelId: string): YoutubeChannelInfo {
    return {
        id: channelId,
        title: `Test channel ${channelId}`,
        description: `Test description for ${channelId}`,
        channelHandle: `@test-${channelId}`,
        avatarUrl: ONE_PIXEL_GIF_DATA_URL,
        videosCount: 0,
        avatar: [
            {
                url: ONE_PIXEL_GIF_DATA_URL,
                width: 88,
                height: 88,
            },
        ],
        banner: [
            {
                url: ONE_PIXEL_GIF_DATA_URL,
                width: 1280,
                height: 351,
            },
        ],
    }
}

export class TestYoutubeChannelService implements YoutubeChannelServiceInterface {
    private channelInfoById = new Map<string, YoutubeChannelInfo>()
    private channelVideosById = new Map<string, YoutubeChannelVideo[]>()

    constructor(private options: TestYoutubeChannelServiceOptions = {}) {
        for (const [channelId, channelInfo] of Object.entries(
            options.channelInfoById ?? {},
        )) {
            this.channelInfoById.set(channelId, channelInfo)
        }
        for (const [channelId, channelVideos] of Object.entries(
            options.channelVideosById ?? {},
        )) {
            this.channelVideosById.set(channelId, channelVideos)
        }
    }

    async searchChannels(query: string): Promise<YoutubeChannelInfo[]> {
        return this.options.searchChannels?.(query) ?? []
    }

    setChannelInfo(params: {
        channelId: string
        channelInfo: YoutubeChannelInfo
    }) {
        this.channelInfoById.set(params.channelId, params.channelInfo)
    }

    async fetchChannelInfo(channelId: string): Promise<YoutubeChannelInfo> {
        if (this.options.fetchChannelInfo) {
            return this.options.fetchChannelInfo(channelId)
        }

        return (
            this.channelInfoById.get(channelId) ??
            buildDefaultYoutubeChannelInfo(channelId)
        )
    }

    setChannelVideos(params: {
        channelId: string
        videos: YoutubeChannelVideo[]
    }) {
        this.channelVideosById.set(params.channelId, params.videos)
    }

    async fetchChannelVideoPage(
        channelId: string,
        options?: Parameters<
            NonNullable<YoutubeChannelServiceInterface['fetchChannelVideoPage']>
        >[1],
    ) {
        if (this.options.fetchChannelVideoPage) {
            return this.options.fetchChannelVideoPage(channelId, options)
        }
        if (options?.pageToken) {
            throw new Error(
                `Unexpected YouTube history page token: ${options.pageToken}`,
            )
        }
        return { videos: await this.fetchChannelVideos(channelId) }
    }

    async fetchChannelVideos(
        channelId: string,
        options: YoutubeChannelVideosFetchOptions = {},
    ): Promise<YoutubeChannelVideo[]> {
        if (this.options.fetchChannelVideos) {
            return this.options.fetchChannelVideos(channelId, options)
        }

        const videos = this.channelVideosById.get(channelId) ?? [
            {
                videoId: `test-video-${channelId}`,
                title: `Test video for ${channelId}`,
                description: `Test video description for ${channelId}`,
                thumbnailUrl: ONE_PIXEL_GIF_DATA_URL,
                publishedText: '1 day ago',
            },
        ]
        const publishedAfterTime = options.publishedAfter
            ? Date.parse(options.publishedAfter)
            : Number.NaN
        const filteredVideos = Number.isFinite(publishedAfterTime)
            ? videos.filter((video) => {
                  const publishedAtTime = video.publishedAt
                      ? Date.parse(video.publishedAt)
                      : Number.NaN
                  return (
                      !Number.isFinite(publishedAtTime) ||
                      publishedAtTime >= publishedAfterTime
                  )
              })
            : videos

        return options.limit === undefined
            ? filteredVideos
            : filteredVideos.slice(0, options.limit)
    }
}

function buildDefaultTweetPayload(tweetId: string): unknown {
    return {
        result: {
            tweetResult: {
                result: {
                    legacy: {
                        full_text: `Test tweet content for ${tweetId}`,
                        created_at: DEFAULT_TWEET_CREATED_AT,
                        entities: {
                            media: [],
                        },
                        extended_entities: {
                            media: [],
                        },
                    },
                    core: {
                        user_results: {
                            result: {
                                core: {
                                    name: 'Test Tweet Author',
                                    screen_name: 'test_tweet_author',
                                },
                            },
                        },
                    },
                },
            },
        },
    }
}

function buildDefaultTwitterProfilePayload(username: string): unknown {
    return {
        result: {
            data: {
                user: {
                    result: {
                        avatar: {
                            image_url: ONE_PIXEL_GIF_DATA_URL,
                        },
                        core: {
                            created_at: DEFAULT_TWEET_CREATED_AT,
                            name: `Test ${username}`,
                            screen_name: username,
                        },
                        legacy: {
                            description: `Test Twitter profile for ${username}`,
                            profile_banner_url: ONE_PIXEL_GIF_DATA_URL,
                        },
                        rest_id: `profile-${username.toLowerCase()}`,
                    },
                },
            },
        },
    }
}

export class TestSocialService implements SocialServiceInterface {
    async fetchRemoteImageAsset() {
        return {
            bytes: ONE_PIXEL_PNG_BYTES,
            contentType: 'image/png',
        }
    }
}

export class TestLinkedInService extends LinkedInService {
    async fetchPublicPost(url: string) {
        return extractLinkedInPostSaveDataFromHtml({
            url,
            html: await this.fetchPublicPostHtml(url),
        })
    }
}

export class TestTwitterService implements TwitterServiceInterface {
    private tweetsById = new Map<string, unknown>()
    private profilesByUsername = new Map<string, unknown>()

    constructor(private options: TestTwitterServiceOptions = {}) {
        for (const [tweetId, payload] of Object.entries(
            options.tweetsById ?? {},
        )) {
            this.tweetsById.set(tweetId, payload)
        }
        for (const [username, payload] of Object.entries(
            options.profilesByUsername ?? {},
        )) {
            this.profilesByUsername.set(username, payload)
        }

        const tweetFixture = loadTweetVideoTranscriptFixture()
        this.tweetsById.set(tweetFixture.tweetId, tweetFixture.tweetPayload)
    }

    setTweet(params: { tweetId: string; payload: unknown }) {
        this.tweetsById.set(params.tweetId, params.payload)
    }

    async fetchBroadcast(
        broadcastId: string,
    ): ReturnType<TwitterServiceInterface['fetchBroadcast']> {
        if (this.options.fetchBroadcast) {
            return this.options.fetchBroadcast(broadcastId)
        }

        throw new Error(
            `Unexpected TestTwitterService.fetchBroadcast call for broadcastId "${broadcastId}"`,
        )
    }

    async fetchTweet(tweetId: string): Promise<unknown> {
        if (this.options.fetchTweet) {
            return this.options.fetchTweet(tweetId)
        }

        if (this.tweetsById.has(tweetId)) {
            return this.tweetsById.get(tweetId)
        }

        if (this.options.strictUnexpectedCalls) {
            throw new Error(
                `Unexpected TestTwitterService.fetchTweet call for tweetId "${tweetId}"`,
            )
        }

        return buildDefaultTweetPayload(tweetId)
    }

    setUserProfile(params: { username: string; payload: unknown }) {
        this.profilesByUsername.set(params.username, params.payload)
    }

    async fetchUserProfileByUsername(username: string): Promise<unknown> {
        if (this.options.fetchUserProfileByUsername) {
            return this.options.fetchUserProfileByUsername(username)
        }

        return (
            this.profilesByUsername.get(username) ??
            buildDefaultTwitterProfilePayload(username)
        )
    }

    async fetchRemoteImageAsset(
        _sourceUrl: string,
    ): Promise<
        Awaited<ReturnType<TwitterServiceInterface['fetchRemoteImageAsset']>>
    > {
        return {
            bytes: ONE_PIXEL_PNG_BYTES,
            contentType: 'image/png',
        }
    }

    async resolveTcoUrl(
        url: string,
    ): ReturnType<TwitterServiceInterface['resolveTcoUrl']> {
        if (this.options.resolveTcoUrl) {
            return this.options.resolveTcoUrl(url)
        }

        return url
    }

    async fetchPublicXUserProfileByUsername(
        username: string,
    ): ReturnType<
        TwitterServiceInterface['fetchPublicXUserProfileByUsername']
    > {
        if (this.options.fetchPublicXUserProfileByUsername) {
            return this.options.fetchPublicXUserProfileByUsername(username)
        }

        if (
            this.profilesByUsername.has(username) ||
            this.options.fetchUserProfileByUsername
        ) {
            const profile = parseTwitterProfilePayload(
                await this.fetchUserProfileByUsername(username),
            )
            return {
                id: profile.author_id,
                name: profile.author_name,
                username: profile.author_handle,
                description: profile.description,
                bioLinks: profile.bio_links,
                profileImageUrl:
                    profile.media.find((entry) => entry.type === 'avatar')
                        ?.original_url ?? null,
                profileBannerUrl:
                    profile.media.find((entry) => entry.type === 'banner')
                        ?.original_url ?? null,
            }
        }

        return {
            id: `x-public-${username.replace(/^@/, '')}`,
            name: username.replace(/^@/, '') || null,
            username: username.replace(/^@/, '') || null,
            description: null,
            profileImageUrl: null,
        }
    }

    async fetchPublicXUserProfileByUserId(
        userId: string,
    ): ReturnType<TwitterServiceInterface['fetchPublicXUserProfileByUserId']> {
        if (this.options.fetchPublicXUserProfileByUserId) {
            return this.options.fetchPublicXUserProfileByUserId(userId)
        }

        return {
            id: userId,
            name: `X User ${userId}`,
            username: `x_user_${userId}`,
            description: null,
            profileImageUrl: null,
        }
    }

    async fetchAuthenticatedUserProfile(
        params: Parameters<
            TwitterServiceInterface['fetchAuthenticatedUserProfile']
        >[0],
    ): ReturnType<TwitterServiceInterface['fetchAuthenticatedUserProfile']> {
        if (this.options.fetchAuthenticatedUserProfile) {
            return this.options.fetchAuthenticatedUserProfile(params)
        }

        if (this.options.authenticatedUserProfile) {
            return this.options.authenticatedUserProfile
        }

        return {
            id: 'test-twitter-user',
            name: 'Test Twitter User',
            username: 'test_user',
            description: 'Test Twitter bio',
            profileImageUrl: 'https://x.example/test-avatar.jpg',
        }
    }
}

export class TestFacebookService implements FacebookServiceInterface {
    private postsByUrl = new Map<string, unknown>()
    private remoteAssetsByUrl = new Map<
        string,
        { bytes: Uint8Array; contentType: string }
    >()

    constructor(private options: TestFacebookServiceOptions = {}) {
        const facebookFixtures = [
            loadFacebookPostFixture(),
            loadFacebookReelFixture(),
            loadFacebookTomBilyeuPostFixture(),
        ]
        for (const fixture of facebookFixtures) {
            this.postsByUrl.set(fixture.url, fixture.payload)
        }
        for (const [url, payload] of Object.entries(options.postsByUrl ?? {})) {
            this.postsByUrl.set(url, payload)
        }
        for (const [sourceUrl, asset] of Object.entries(
            options.remoteAssetsByUrl ?? {},
        )) {
            this.remoteAssetsByUrl.set(sourceUrl, asset)
        }
    }

    async fetchPost(url: string): Promise<unknown> {
        if (this.options.fetchPost) {
            return this.options.fetchPost(url)
        }

        return this.postsByUrl.get(url) ?? { url }
    }

    async fetchRemoteAsset(
        sourceUrl: string,
    ): Promise<{ bytes: Uint8Array; contentType: string }> {
        if (this.options.fetchRemoteAsset) {
            return this.options.fetchRemoteAsset(sourceUrl)
        }

        const configuredAsset = this.remoteAssetsByUrl.get(sourceUrl)
        if (configuredAsset) {
            return configuredAsset
        }

        return {
            bytes: ONE_PIXEL_PNG_BYTES,
            contentType: 'image/png',
        }
    }
}

function buildDefaultInstagramPayload(url: string): unknown {
    const parsed = new URL(url)
    const parts = parsed.pathname.split('/').filter(Boolean)
    const handle = parts.length === 1 ? parts[0] : 'test-instagram-author'

    if (parts.length === 1) {
        return {
            media: [
                {
                    url: ONE_PIXEL_GIF_DATA_URL,
                    thumb: ONE_PIXEL_GIF_DATA_URL,
                    is_video: false,
                    caption: '',
                },
            ],
            owner: {
                username: handle,
                id: 123456,
                profile_picture: ONE_PIXEL_GIF_DATA_URL,
                follower_count: 10,
                following_count: 20,
                biography: 'Test Instagram bio',
                full_name: 'Test Instagram Profile',
                is_private: false,
                is_verified: false,
                bio_links: ['https://example.com'],
            },
        }
    }

    return {
        media: [
            {
                url: ONE_PIXEL_GIF_DATA_URL,
                thumb: ONE_PIXEL_GIF_DATA_URL,
                is_video: false,
                caption: 'Test Instagram caption',
            },
        ],
        owner: {
            username: 'test-instagram-author',
            id: 123456,
            profile_picture: ONE_PIXEL_GIF_DATA_URL,
            full_name: 'Test Instagram Author',
        },
    }
}

export class TestInstagramService implements InstagramServiceInterface {
    private payloadsByUrl = new Map<string, unknown>()
    private profilePayloadsByUsername = new Map<string, unknown>()
    private remoteAssetsByUrl = new Map<
        string,
        { bytes: Uint8Array; contentType: string }
    >()

    constructor(private options: TestInstagramServiceOptions = {}) {
        for (const [url, payload] of Object.entries(
            options.payloadsByUrl ?? {},
        )) {
            this.payloadsByUrl.set(url, payload)
        }
        for (const [username, payload] of Object.entries(
            options.profilePayloadsByUsername ?? {},
        )) {
            this.profilePayloadsByUsername.set(
                username.trim().replace(/^@+/, '').toLowerCase(),
                payload,
            )
        }
        for (const [sourceUrl, asset] of Object.entries(
            options.remoteAssetsByUrl ?? {},
        )) {
            this.remoteAssetsByUrl.set(sourceUrl, asset)
        }
    }

    async fetchContent(url: string): Promise<unknown> {
        if (this.options.fetchContent) {
            return this.options.fetchContent(url)
        }

        return this.payloadsByUrl.get(url) ?? buildDefaultInstagramPayload(url)
    }

    async fetchProfile(username: string): Promise<unknown> {
        if (this.options.fetchProfile) {
            return this.options.fetchProfile(username)
        }

        const normalizedUsername = username
            .trim()
            .replace(/^@+/, '')
            .toLowerCase()
        return (
            this.profilePayloadsByUsername.get(normalizedUsername) ?? {
                result: {
                    id: '123456',
                    username: normalizedUsername || 'test-instagram-author',
                    full_name: 'Test Instagram Author',
                    biography: 'Test Instagram profile biography',
                    is_private: false,
                    profile_pic_url_hd: ONE_PIXEL_GIF_DATA_URL,
                    edge_followed_by: {
                        count: 1000,
                    },
                    edge_follow: {
                        count: 100,
                    },
                },
            }
        )
    }

    async fetchRemoteAsset(
        sourceUrl: string,
    ): Promise<{ bytes: Uint8Array; contentType: string }> {
        if (this.options.fetchRemoteAsset) {
            return this.options.fetchRemoteAsset(sourceUrl)
        }

        const configuredAsset = this.remoteAssetsByUrl.get(sourceUrl)
        if (configuredAsset) {
            return configuredAsset
        }

        return {
            bytes: ONE_PIXEL_PNG_BYTES,
            contentType: 'image/png',
        }
    }
}

function buildDefaultTiktokPayload(videoId: string): unknown {
    return {
        itemInfo: {
            itemStruct: {
                id: videoId,
                desc: `Test TikTok description for ${videoId}`,
                originalUrl: `https://www.tiktok.com/@test/video/${videoId}`,
                music: {
                    id: `music-${videoId}`,
                    title: `Test sound for ${videoId}`,
                    playUrl: `https://media.test/tiktok-audio/${videoId}.mp3`,
                },
                author: {
                    id: `author-${videoId}`,
                    uniqueId: 'test-author',
                    nickname: 'Test TikTok Author',
                    signature: 'Test TikTok signature',
                    avatarMedium: ONE_PIXEL_GIF_DATA_URL,
                },
                video: {
                    originCover: ONE_PIXEL_GIF_DATA_URL,
                    subtitleInfos: [
                        {
                            LanguageCodeName: 'eng-US',
                            Url: DEFAULT_TIKTOK_SUBTITLE_DATA_URL,
                            url: DEFAULT_TIKTOK_SUBTITLE_DATA_URL,
                        },
                    ],
                },
            },
        },
    }
}

export class TestTiktokService implements TiktokServiceInterface {
    private postsById = new Map<string, unknown>()

    constructor(private options: TestTiktokServiceOptions = {}) {
        for (const [videoId, payload] of Object.entries(
            options.postsById ?? {},
        )) {
            this.postsById.set(videoId, payload)
        }

        const tiktokFixture = loadTiktokFixture()
        this.postsById.set(tiktokFixture.videoId, tiktokFixture.mockedPayload)
    }

    setPostDetail(params: { videoId: string; payload: unknown }) {
        this.postsById.set(params.videoId, params.payload)
    }

    async fetchPostDetail(videoId: string): Promise<unknown> {
        if (this.options.fetchPostDetail) {
            return this.options.fetchPostDetail(videoId)
        }

        return this.postsById.get(videoId) ?? buildDefaultTiktokPayload(videoId)
    }

    async fetchRemoteAsset(
        _sourceUrl: string,
    ): Promise<
        Awaited<ReturnType<TiktokServiceInterface['fetchRemoteAsset']>>
    > {
        return {
            bytes: ONE_PIXEL_PNG_BYTES,
            contentType: 'image/png',
        }
    }

    async fetchSubtitle(_subtitleUrl: string): Promise<string> {
        return 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nTest TikTok subtitle\n'
    }
}

function buildDefaultRedditBody(url: string): Reddit3PostResponse {
    const parsed = new URL(url)
    const pathParts = parsed.pathname.split('/').filter(Boolean)
    const subreddit = pathParts[1] ?? 'test'
    const postId = pathParts[3] ?? 'test-post'

    return {
        meta: {
            version: 'test',
            status: 200,
            copywrite: 'test',
            totalComments: 0,
        },
        body: {
            post: {
                id: postId,
                subreddit,
                title: `Test Reddit post ${postId}`,
                selftext: `Test reddit body for ${postId}`,
                author: 'test_reddit_author',
                permalink: `/r/${subreddit}/comments/${postId}/test-post/`,
                subreddit_id: `t5_${subreddit}`,
                url,
                url_overridden_by_dest: url,
                thumbnail: '',
                is_self: true,
                is_video: false,
            },
            post_comments: [],
        },
    }
}

function buildRedditResult(url: string): FetchRedditPostByUrlResult {
    const body = buildDefaultRedditBody(url)
    const headers = new Headers(DEFAULT_REDDIT_RATE_LIMIT_HEADERS)
    return {
        body,
        entity: mapReddit3PostToEntity(body),
        rateLimit: parseReddit3RateLimitInfo(headers),
    }
}

function buildRedditFetchResponse(permalink: string): RedditFetchResponse {
    const url = `https://www.reddit.com${permalink}`
    const entity = buildRedditResult(url).entity
    const now = Date.now()
    return {
        data: {
            children: [
                {
                    data: {
                        ...entity,
                        created_at: now,
                        updated_at: now,
                    },
                },
            ],
        },
    }
}

function buildDefaultSubredditAboutBody(
    subredditName: string,
): Reddit60SubredditAboutResponse {
    const normalizedName = subredditName.replace(/^r\//i, '').trim() || 'test'
    return {
        status: 'success',
        body: {
            data: {
                display_name: normalizedName,
                display_name_prefixed: `r/${normalizedName}`,
                name: `t5_${normalizedName.toLowerCase()}`,
                title: normalizedName,
                public_description: `Test subreddit description for ${normalizedName}`,
                subscribers: 42,
                active_user_count: 3,
                community_icon: ONE_PIXEL_GIF_DATA_URL,
                banner_background_image: ONE_PIXEL_GIF_DATA_URL,
            },
        },
    }
}

function buildSubredditResult(name: string): FetchSubredditByNameResult {
    const body = buildDefaultSubredditAboutBody(name)
    return {
        body,
        entity: mapSubredditAboutToEntity(body, {
            subredditName: name,
        }),
    }
}

export class TestRedditService implements RedditServiceInterface {
    private postsByUrl = new Map<string, FetchRedditPostByUrlResult>()
    private postsByPermalink = new Map<string, RedditFetchResponse>()
    private subredditsByName = new Map<string, FetchSubredditByNameResult>()
    private shareUrlRedirects = new Map<string, string>()

    constructor(private options: TestRedditServiceOptions = {}) {
        for (const [url, result] of Object.entries(options.postsByUrl ?? {})) {
            this.postsByUrl.set(url, result)
        }
        for (const [permalink, result] of Object.entries(
            options.postsByPermalink ?? {},
        )) {
            this.postsByPermalink.set(permalink, result)
        }
        for (const [name, result] of Object.entries(
            options.subredditsByName ?? {},
        )) {
            this.subredditsByName.set(name.toLowerCase(), result)
        }
        for (const [sourceUrl, resolvedUrl] of Object.entries(
            options.shareUrlRedirects ?? {},
        )) {
            this.shareUrlRedirects.set(sourceUrl, resolvedUrl)
        }

        const redditFixture = loadRedditFixture()
        const fixtureHeaders = new Headers(redditFixture.rateLimitHeaders)
        this.postsByUrl.set(redditFixture.postUrl, {
            body: redditFixture.rawBody,
            entity: mapReddit3PostToEntity(redditFixture.rawBody),
            rateLimit: parseReddit3RateLimitInfo(fixtureHeaders),
        })
    }

    setPostByUrl(params: { url: string; result: FetchRedditPostByUrlResult }) {
        this.postsByUrl.set(params.url, params.result)
    }

    setPostByPermalink(params: {
        permalink: string
        result: RedditFetchResponse
    }) {
        this.postsByPermalink.set(params.permalink, params.result)
    }

    setSubredditByName(params: {
        name: string
        result: FetchSubredditByNameResult
    }) {
        this.subredditsByName.set(params.name.toLowerCase(), params.result)
    }

    setShareUrlRedirect(params: { sourceUrl: string; resolvedUrl: string }) {
        this.shareUrlRedirects.set(params.sourceUrl, params.resolvedUrl)
    }

    async fetchRedditPost(permalink: string): Promise<RedditFetchResponse> {
        if (this.options.fetchRedditPost) {
            return this.options.fetchRedditPost(permalink)
        }

        return (
            this.postsByPermalink.get(permalink) ??
            buildRedditFetchResponse(permalink)
        )
    }

    async fetchPostByUrl(url: string): Promise<FetchRedditPostByUrlResult> {
        if (this.options.fetchPostByUrl) {
            return this.options.fetchPostByUrl(url)
        }

        return this.postsByUrl.get(url) ?? buildRedditResult(url)
    }

    async fetchRemoteAsset(
        _sourceUrl: string,
    ): Promise<
        Awaited<ReturnType<RedditServiceInterface['fetchRemoteAsset']>>
    > {
        return {
            bytes: ONE_PIXEL_PNG_BYTES,
            contentType: 'image/png',
        }
    }

    async resolveVideoAudioFileUrl(
        videoUrl: string | undefined,
    ): Promise<string | undefined> {
        return videoUrl
    }

    async resolveShareUrl(url: string): Promise<string> {
        if (this.options.resolveShareUrl) {
            return this.options.resolveShareUrl(url)
        }

        return this.shareUrlRedirects.get(url) ?? url
    }

    async fetchSubredditByName(
        name: string,
    ): Promise<FetchSubredditByNameResult> {
        if (this.options.fetchSubredditByName) {
            return this.options.fetchSubredditByName(name)
        }

        const normalizedName = name.replace(/^r\//i, '').toLowerCase()
        return (
            this.subredditsByName.get(normalizedName) ??
            buildSubredditResult(normalizedName)
        )
    }
}

function buildDefaultMediaTranscription(
    url: string,
): MediaTranscriptionResponse {
    return {
        text: `Test transcription for ${url}`,
        segments: [
            {
                start: 0,
                end: 2,
                text: `Test transcription for ${url}`,
            },
        ],
        transcription_info: {
            language: 'en',
        },
    }
}

export class TestMediaTranscriptionService implements MediaTranscriptionServiceInterface {
    private transcriptionsByUrl = new Map<string, MediaTranscriptionResponse>()
    private transcriptionErrorsByUrl = new Map<string, string>()

    constructor(private options: TestMediaTranscriptionServiceOptions = {}) {
        for (const [url, transcription] of Object.entries(
            options.transcriptionsByUrl ?? {},
        )) {
            this.transcriptionsByUrl.set(url, transcription)
        }
        for (const [url, errorMessage] of Object.entries(
            options.transcriptionErrorsByUrl ?? {},
        )) {
            this.transcriptionErrorsByUrl.set(url, errorMessage)
        }

        const tweetFixture = loadTweetVideoTranscriptFixture()
        const parsedTweet = parseTweetPayload(
            tweetFixture.tweetPayload,
            tweetFixture.tweetId,
        )
        const fixtureCandidateUrls = new Set<string>([
            tweetFixture.transcriptionVideoUrl,
        ])
        for (const video of extractTwitterVideoMediaEntries(parsedTweet)) {
            if (video.original_url?.trim()) {
                fixtureCandidateUrls.add(video.original_url.trim())
            }
            if (video.audio_url?.trim()) {
                fixtureCandidateUrls.add(video.audio_url.trim())
            }
        }
        for (const url of fixtureCandidateUrls) {
            this.transcriptionsByUrl.set(
                url,
                tweetFixture.transcriptionResponse,
            )
        }
    }

    setTranscription(params: {
        url: string
        transcription: MediaTranscriptionResponse
    }) {
        this.transcriptionErrorsByUrl.delete(params.url)
        this.transcriptionsByUrl.set(params.url, params.transcription)
    }

    setTranscriptionError(params: { url: string; errorMessage: string }) {
        this.transcriptionsByUrl.delete(params.url)
        this.transcriptionErrorsByUrl.set(params.url, params.errorMessage)
    }

    async transcribeMediaUrl(
        url: string,
        options?: Parameters<
            MediaTranscriptionServiceInterface['transcribeMediaUrl']
        >[1],
    ): Promise<MediaTranscriptionResponse> {
        if (this.options.transcribeMediaUrl) {
            return this.options.transcribeMediaUrl(url, options)
        }

        if (options?.testMode?.enabled === true) {
            return options.testMode.mockTranscript
        }

        if (this.transcriptionsByUrl.has(url)) {
            return this.transcriptionsByUrl.get(
                url,
            ) as MediaTranscriptionResponse
        }

        if (this.transcriptionErrorsByUrl.has(url)) {
            throw new Error(this.transcriptionErrorsByUrl.get(url) as string)
        }

        if (this.options.strictUnexpectedCalls) {
            throw new Error(
                `Unexpected TestMediaTranscriptionService.transcribeMediaUrl call for url "${url}"`,
            )
        }

        return buildDefaultMediaTranscription(url)
    }

    async transcribeMediaBytes(
        media: {
            bytes: Uint8Array
            mimeType: string
            fileName?: string
        },
        options?: Parameters<
            MediaTranscriptionServiceInterface['transcribeMediaBytes']
        >[1],
    ): Promise<MediaTranscriptionResponse> {
        if (this.options.transcribeMediaBytes) {
            return this.options.transcribeMediaBytes(media, options)
        }

        if (options?.testMode?.enabled === true) {
            return options.testMode.mockTranscript
        }

        return buildDefaultMediaTranscription(
            media.fileName ??
                `bytes:${media.mimeType}:${media.bytes.byteLength}`,
        )
    }
}

export class TestXaiSpeechToTextService implements XaiSpeechToTextServiceInterface {
    private transcriptionsByUrl = new Map<string, MediaTranscriptionResponse>()
    private transcriptionErrorsByUrl = new Map<string, string>()

    constructor(private options: TestXaiSpeechToTextServiceOptions = {}) {
        for (const [url, transcription] of Object.entries(
            options.transcriptionsByUrl ?? {},
        )) {
            this.transcriptionsByUrl.set(url, transcription)
        }
        for (const [url, errorMessage] of Object.entries(
            options.transcriptionErrorsByUrl ?? {},
        )) {
            this.transcriptionErrorsByUrl.set(url, errorMessage)
        }
    }

    setTranscription(params: {
        url: string
        transcription: MediaTranscriptionResponse
    }) {
        this.transcriptionErrorsByUrl.delete(params.url)
        this.transcriptionsByUrl.set(params.url, params.transcription)
    }

    setTranscriptionError(params: { url: string; errorMessage: string }) {
        this.transcriptionsByUrl.delete(params.url)
        this.transcriptionErrorsByUrl.set(params.url, params.errorMessage)
    }

    async transcribeMediaUrl(
        url: string,
        options?: {
            language?: string
        },
    ): Promise<MediaTranscriptionResponse> {
        if (this.options.transcribeMediaUrl) {
            return this.options.transcribeMediaUrl(url, options)
        }

        if (this.transcriptionsByUrl.has(url)) {
            return this.transcriptionsByUrl.get(
                url,
            ) as MediaTranscriptionResponse
        }

        if (this.transcriptionErrorsByUrl.has(url)) {
            throw new Error(this.transcriptionErrorsByUrl.get(url) as string)
        }

        if (this.options.strictUnexpectedCalls) {
            throw new Error(
                `Unexpected TestXaiSpeechToTextService.transcribeMediaUrl call for url "${url}"`,
            )
        }

        return {
            text: '',
            segments: [],
            transcription_info: { language: options?.language ?? 'en' },
        }
    }
}

export class TestTwitterBotService implements TwitterBotServiceInterface {
    constructor(private options: TestTwitterBotServiceOptions = {}) {}

    getWebhookCrcResponseToken(crcToken: string): string {
        return (
            this.options.getWebhookCrcResponseToken?.(crcToken) ??
            `sha256=test-${crcToken}`
        )
    }

    verifyWebhookSignature(
        rawBody: string,
        signatureHeader: string | null,
    ): boolean {
        return (
            this.options.verifyWebhookSignature?.(rawBody, signatureHeader) ??
            true
        )
    }

    async createPost(params: {
        text: string
        inReplyToTweetId?: string
    }): Promise<{ id: string }> {
        if (this.options.createPost) {
            return this.options.createPost(params)
        }

        return { id: `test-post-${Math.max(1, params.text.length)}` }
    }
}

function buildDefaultRevenueCatCustomerState(
    userId: string,
): RevenueCatCustomerState {
    return {
        originalAppUserId: userId,
        hasActiveAppStoreEntitlement: false,
        hasActiveMobileEntitlement: false,
        activeMobileProductIds: [],
    }
}

function buildDefaultAssemblyAITranscription(source: string) {
    return {
        transcript: [
            {
                offset: '00:00',
                text: `Test transcription for ${source}`,
                duration: 2,
            },
        ],
        transcriptText: `Test transcription for ${source}`,
    }
}

export class TestScraperService implements ScraperServiceInterface {
    private jsonByUrl = new Map<string, unknown>()

    constructor(private options: TestScraperServiceOptions = {}) {
        for (const [url, value] of Object.entries(options.jsonByUrl ?? {})) {
            this.jsonByUrl.set(url, value)
        }
    }

    setJSON(params: { url: string; payload: unknown }) {
        this.jsonByUrl.set(params.url, params.payload)
    }

    async fetchJSON<T>(urlToScrape: string): Promise<T> {
        if (this.options.fetchJSON) {
            return this.options.fetchJSON<T>(urlToScrape)
        }

        if (!this.jsonByUrl.has(urlToScrape)) {
            throw new Error(
                `No test scraper payload configured for ${urlToScrape}`,
            )
        }

        return this.jsonByUrl.get(urlToScrape) as T
    }
}

export class TestAirtableService implements AirtableServiceInterface {
    private usersByEmail = new Map<string, AirtableUser>()

    constructor(private options: TestAirtableServiceOptions = {}) {
        for (const [email, user] of Object.entries(
            options.usersByEmail ?? {},
        )) {
            this.usersByEmail.set(email, user)
        }
    }

    setUser(user: AirtableUser) {
        this.usersByEmail.set(user.email, user)
    }

    getUser(email: string): AirtableUser | undefined {
        return this.usersByEmail.get(email)
    }

    async createOrUpdateUser(user: AirtableUser): Promise<void> {
        if (this.options.createOrUpdateUser) {
            return this.options.createOrUpdateUser(user)
        }

        this.usersByEmail.set(user.email, user)
    }
}

export class TestFeaturebaseService implements FeaturebaseServiceInterface {
    readonly contacts: FeaturebaseContact[] = []

    constructor(private options: TestFeaturebaseServiceOptions = {}) {}

    async upsertContact(contact: FeaturebaseContact): Promise<void> {
        if (this.options.upsertContact) {
            return this.options.upsertContact(contact)
        }
        this.contacts.push(contact)
    }
}

export class TestAssemblyAIService implements AssemblyAIServiceInterface {
    private transcriptsByAudioUrl = new Map<
        string,
        ReturnType<typeof buildDefaultAssemblyAITranscription>
    >()

    constructor(private options: TestAssemblyAIServiceOptions = {}) {
        for (const [audioUrl, transcription] of Object.entries(
            options.transcriptsByAudioUrl ?? {},
        )) {
            this.transcriptsByAudioUrl.set(audioUrl, transcription)
        }
    }

    setTranscript(params: {
        audioUrl: string
        transcription: ReturnType<typeof buildDefaultAssemblyAITranscription>
    }) {
        this.transcriptsByAudioUrl.set(params.audioUrl, params.transcription)
    }

    async transcribeAudioFile(audioUrl: string) {
        if (this.options.transcribeAudioFile) {
            return this.options.transcribeAudioFile(audioUrl)
        }

        return (
            this.transcriptsByAudioUrl.get(audioUrl) ??
            buildDefaultAssemblyAITranscription(audioUrl)
        )
    }

    async transcribeAudioBuffer(audioBuffer: Buffer) {
        if (this.options.transcribeAudioBuffer) {
            return this.options.transcribeAudioBuffer(audioBuffer)
        }

        return buildDefaultAssemblyAITranscription(
            `buffer:${audioBuffer.toString('base64').slice(0, 16)}`,
        )
    }

    async getTranscriptStatus(transcriptId: string): Promise<unknown> {
        if (this.options.getTranscriptStatus) {
            return this.options.getTranscriptStatus(transcriptId)
        }

        return {
            id: transcriptId,
            status: 'completed',
        }
    }
}

export class TestRevenueCatService implements RevenueCatServiceInterface {
    private customerStateByUserId = new Map<string, RevenueCatCustomerState>()

    constructor(private options: TestRevenueCatServiceOptions = {}) {
        for (const [userId, state] of Object.entries(
            options.customerStateByUserId ?? {},
        )) {
            this.customerStateByUserId.set(userId, state)
        }
    }

    setCustomerState(params: {
        userId: string
        customerState: RevenueCatCustomerState
    }) {
        this.customerStateByUserId.set(params.userId, params.customerState)
    }

    async getCustomerState(
        appUserId: string,
    ): Promise<RevenueCatCustomerState> {
        if (this.options.getCustomerState) {
            return this.options.getCustomerState(appUserId)
        }

        return (
            this.customerStateByUserId.get(appUserId) ??
            buildDefaultRevenueCatCustomerState(appUserId)
        )
    }
}

export function createHighPriorityTestServices(
    overrides: TestBackendServiceOverrides = {},
) {
    return {
        youtubeTranscripts: new TestYoutubeTranscriptService(
            overrides.youtubeTranscripts,
        ),
        youtubeChannels: new TestYoutubeChannelService(
            overrides.youtubeChannels,
        ),
        twitter: new TestTwitterService(overrides.twitter),
        facebook: new TestFacebookService(overrides.facebook),
        instagram: new TestInstagramService(overrides.instagram),
        tiktok: new TestTiktokService(overrides.tiktok),
        reddit: new TestRedditService(overrides.reddit),
        mediaTranscription: new TestMediaTranscriptionService(
            overrides.mediaTranscription,
        ),
        xaiSpeechToText: new TestXaiSpeechToTextService(
            overrides.xaiSpeechToText,
        ),
        twitterBot: new TestTwitterBotService(overrides.twitterBot),
        stripe: new TestStripeService(overrides.stripe),
        revenueCat: new TestRevenueCatService(overrides.revenueCat),
    }
}

export function createRemainingTestServices(
    overrides: TestBackendServiceOverrides = {},
) {
    return {
        scrapers: new TestScraperService(overrides.scrapers),
        airtable: new TestAirtableService(overrides.airtable),
        featurebase: new TestFeaturebaseService(overrides.featurebase),
        assemblyAI: new TestAssemblyAIService(overrides.assemblyAI),
        sharingInvites: new TestSharingInviteService(overrides.sharingInvites),
        pdfIngestionRunner:
            overrides.pdfIngestionRunner ?? new TestPdfIngestionRunnerService(),
        autoTaggingBackfillRunner:
            overrides.autoTaggingBackfillRunner ??
            new TestAutoTaggingBackfillRunnerService(),
        saveContentBulkImportRunner:
            overrides.saveContentBulkImportRunner ??
            new TestSaveContentBulkImportRunnerService(),
        mediaTranscriptionRunner:
            overrides.mediaTranscriptionRunner ??
            new TestMediaTranscriptionRunnerService(),
        books: new TestBooksService(overrides.books),
    }
}

export function createTestBackendServices(options?: {
    openRouter?: BackendServicesModules['openRouter']
    overrides?: TestBackendServiceOverrides
    db?: BackendDatabaseClient
}): BackendServicesModules {
    const highPriorityServices = createHighPriorityTestServices(
        options?.overrides,
    )
    const remainingServices = createRemainingTestServices(options?.overrides)

    return {
        ...createBackendServices({
            db: options?.db,
            contentEnrichmentFetch: (input, init) =>
                globalThis.fetch(input, init),
        }),
        social: new TestSocialService(),
        linkedIn: new TestLinkedInService((input, init) =>
            globalThis.fetch(input, init),
        ),
        images: new ImagesService((input, init) =>
            globalThis.fetch(input, init),
        ),
        youtube: new YoutubeService((input, init) =>
            globalThis.fetch(input, init),
        ),
        providerRuntime: new (class extends ProviderRuntimeService {
            async listConnectionsForUser() {
                return []
            }
        })({}),
        runtimeConfig: createRuntimeConfig({
            environment: {
                useEmulator: true,
                mode: 'test',
                publicOrigin: 'http://localhost:54321',
            },
            localPublicImageFunctionBaseUrl: 'http://localhost:54321',
        }),
        crypto: new CryptoService(globalThis.crypto),
        openRouter:
            options?.openRouter ??
            createFallbackTestOpenRouterService(options?.overrides?.openRouter),
        youtubeTranscripts: highPriorityServices.youtubeTranscripts,
        youtubeChannels: highPriorityServices.youtubeChannels,
        twitter: highPriorityServices.twitter,
        facebook: highPriorityServices.facebook,
        instagram: highPriorityServices.instagram,
        tiktok: highPriorityServices.tiktok,
        reddit: highPriorityServices.reddit,
        stripe: highPriorityServices.stripe,
        revenueCat: highPriorityServices.revenueCat,
        scrapers: remainingServices.scrapers,
        airtable: remainingServices.airtable,
        featurebase: remainingServices.featurebase,
        assemblyAI: remainingServices.assemblyAI,
        sharingInvites: remainingServices.sharingInvites,
        pdfIngestionRunner: remainingServices.pdfIngestionRunner,
        autoTaggingBackfillRunner: remainingServices.autoTaggingBackfillRunner,
        saveContentBulkImportRunner:
            remainingServices.saveContentBulkImportRunner,
        mediaTranscriptionRunner: remainingServices.mediaTranscriptionRunner,
        books: remainingServices.books,
        mediaTranscription: highPriorityServices.mediaTranscription,
        xaiSpeechToText: highPriorityServices.xaiSpeechToText,
        twitterBot: highPriorityServices.twitterBot,
    }
}
