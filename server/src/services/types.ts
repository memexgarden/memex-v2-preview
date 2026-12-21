import type {
    CoreServices,
    EdgeRuntimeServiceInterface,
} from '../features/core/types'
import type { XCredentialSetupServiceInterface } from '../features/twitter/services/types'
import type {
    OpenRouterChatServiceInterface,
    OpenRouterEmbeddingServiceInterface,
    OpenRouterServiceInterface,
} from '../features/open-router/types'
import type { TypeSafeServiceInterface } from '../features/typesafe/services/types'
import type { TwitterServiceInterface } from '../features/twitter/services/index'
import type { XOwnKeysServiceInterface } from '../features/twitter/types'
import type { FacebookServiceInterface } from '../features/facebook/services/index'
import type { InstagramServiceInterface } from '../features/instagram/services/index'
import type { TiktokServiceInterface } from '../features/tiktok/types'
import type { RumbleServiceInterface } from '../features/rumble/services'
import type { StripeServiceInterface } from '../features/entitlements/services/index'
import type { RevenueCatServiceInterface } from '../features/entitlements/services/revenuecat'
import type {
    YoutubeServiceInterface,
    YoutubeChannelServiceInterface,
    YoutubeTranscriptServiceInterface,
} from '../features/youtube/services/index'
import type { ScraperServiceInterface } from '../features/scrapers/types'
import type { AirtableServiceInterface } from '../features/airtable/types'
import type { FeaturebaseServiceInterface } from '../features/featurebase/services/index'
import type { RedditServiceInterface } from '../features/reddit/services/index'
import type { SocialServiceInterface } from '../features/social/types'
import type { ImagesServiceInterface } from '../features/images/services'
import type { SearchServiceInterface } from '../features/search/services/postgrest-search-service'
import type { ContentEmbeddingConcurrency } from '../features/search/logic/content-embedding-concurrency'
import type {
    AuthServiceInterface,
    AuthAdminServiceInterface,
} from '../features/auth/services'
import type { ContentEnrichmentServiceInterface } from '../features/content-enrichment/services/content-enrichment-service'
import type { UsersServiceInterface } from '../features/users/services'
import type { PageInteractionsServiceInterface } from '../features/page-interactions/services'
import type { MediaTranscriptionServiceInterface } from '../features/media-transcription/services/index'
import type { XaiSpeechToTextServiceInterface } from '../features/xai/services/index'
import type { TwitterBotServiceInterface } from '../features/twitter-bot/services/types'
import type { SharingInviteServiceInterface } from '../features/sharing/services/index'
import type { BooksServiceInterface } from '../features/books/services/index'
import type { PdfIngestionRunnerServiceInterface } from '../features/pdf-ingestion/services/index'
import type { AutoTaggingBackfillRunnerServiceInterface } from '../features/auto-tagging/services/index'
import type {
    MediaTranscriptionRunnerServiceInterface,
    SaveContentBulkImportRunnerServiceInterface,
} from '../features/page-interactions/services/index'
import type { ProviderRuntimeServiceInterface } from '../features/ai-runtime/services/index'
import type { EmojiDataServiceInterface } from '../features/emoji-data/services/index'
import type { BlogServiceInterface } from '../features/blog/types'
import type { KindleClippingsServiceInterface } from '../features/kindle-clippings/services/index'
import type { CloudFunctionServiceInterface } from './cloud-function-service'
import type { LinkedInServiceInterface } from '../features/linkedIn/services'
import type { SafeOutboundRequestServiceInterface } from './safe-outbound-request-service'
import type { RemoteImageServiceInterface } from './remote-image-service'
import type { CryptoServiceInterface } from '@app/common/services/crypto'
import type { BackendSentryServiceInterface } from '../features/error-handling/services/sentry'
import type { RuntimeConfig } from '@app/common/services/runtime-config'
import type { MemexV1StoredWebHtmlServiceInterface } from '../features/memex-v1-migration/source'

export interface AssemblyAIServiceInterface {
    transcribeAudioFile(
        audioUrl: string,
        options: { maxDurationSeconds: number },
    ): Promise<{
        transcript: Array<{
            offset: string
            text: string
            duration: number
        }>
        transcriptText: string
    }>
    transcribeAudioBuffer(
        audioBuffer: Buffer,
        options: { maxDurationSeconds: number },
    ): Promise<{
        transcript: Array<{
            offset: string
            text: string
            duration: number
        }>
        transcriptText: string
    }>
    getTranscriptStatus(transcriptId: string): Promise<unknown>
}

export interface BackendServicesModules extends CoreServices {
    runtimeConfig: RuntimeConfig
    edgeRuntime: EdgeRuntimeServiceInterface
    contentEmbeddingConcurrency: ContentEmbeddingConcurrency
    crypto: CryptoServiceInterface
    backendSentry: BackendSentryServiceInterface
    xCredentialSetup: XCredentialSetupServiceInterface
    social: SocialServiceInterface
    images: ImagesServiceInterface
    search: SearchServiceInterface
    auth: AuthServiceInterface
    authAdmin: AuthAdminServiceInterface
    contentEnrichment: ContentEnrichmentServiceInterface
    users: UsersServiceInterface
    pageInteractions: PageInteractionsServiceInterface
    memexV1Source: MemexV1StoredWebHtmlServiceInterface
    cloudFunctions: CloudFunctionServiceInterface
    linkedIn: LinkedInServiceInterface
    safeOutboundRequests: SafeOutboundRequestServiceInterface
    remoteImages: RemoteImageServiceInterface
    blog: BlogServiceInterface
    kindleClippings: KindleClippingsServiceInterface
    emojiData: EmojiDataServiceInterface
    openRouter: OpenRouterServiceInterface
    openRouterChat: OpenRouterChatServiceInterface
    openRouterEmbeddings: OpenRouterEmbeddingServiceInterface
    typeSafe: TypeSafeServiceInterface
    youtubeTranscripts: YoutubeTranscriptServiceInterface
    youtubeChannels: YoutubeChannelServiceInterface
    youtube: YoutubeServiceInterface
    twitter: TwitterServiceInterface
    xOwnKeys: XOwnKeysServiceInterface
    facebook: FacebookServiceInterface
    instagram: InstagramServiceInterface
    tiktok: TiktokServiceInterface
    rumble: RumbleServiceInterface
    reddit: RedditServiceInterface
    stripe: StripeServiceInterface
    revenueCat: RevenueCatServiceInterface
    scrapers: ScraperServiceInterface
    airtable: AirtableServiceInterface
    featurebase: FeaturebaseServiceInterface
    assemblyAI: AssemblyAIServiceInterface
    mediaTranscription: MediaTranscriptionServiceInterface
    xaiSpeechToText: XaiSpeechToTextServiceInterface
    twitterBot: TwitterBotServiceInterface
    sharingInvites: SharingInviteServiceInterface
    books: BooksServiceInterface
    pdfIngestionRunner: PdfIngestionRunnerServiceInterface
    autoTaggingBackfillRunner: AutoTaggingBackfillRunnerServiceInterface
    saveContentBulkImportRunner: SaveContentBulkImportRunnerServiceInterface
    mediaTranscriptionRunner: MediaTranscriptionRunnerServiceInterface
    providerRuntime?: ProviderRuntimeServiceInterface
}
