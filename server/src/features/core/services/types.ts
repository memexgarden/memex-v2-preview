import type { CoreServices, EdgeRuntimeServiceInterface } from "../types";
import type { XCredentialSetupServiceInterface } from "../../twitter/services/types";
import type {
  OpenRouterChatServiceInterface,
  OpenRouterEmbeddingServiceInterface,
  OpenRouterServiceInterface,
} from "../../open-router/types";
import type { TypeSafeServiceInterface } from "../../typesafe/services/types";
import type { TwitterServiceInterface } from "../../twitter/types";
import type { XOwnKeysServiceInterface } from "../../twitter/types";
import type { FacebookServiceInterface } from "../../facebook/services/facebook-service";
import type { InstagramServiceInterface } from "../../instagram/types";
import type { TiktokServiceInterface } from "../../tiktok/types";
import type { RumbleServiceInterface } from "../../rumble/types";
import type { StripeServiceInterface } from "../../entitlements/services/types";
import type { RevenueCatServiceInterface } from "../../entitlements/utils/revenuecat";
import type { YoutubeServiceInterface } from "../../youtube/services/types";
import type {
  YoutubeChannelServiceInterface,
  YoutubeTranscriptServiceInterface,
} from "../../youtube/types";
import type { ScraperServiceInterface } from "../../scrapers/types";
import type { AirtableServiceInterface } from "../../airtable/types";
import type { FeaturebaseServiceInterface } from "../../featurebase/services/featurebase-service";
import type { RedditServiceInterface } from "../../reddit/types";
import type { SocialServiceInterface } from "../../social/types";
import type { ImagesServiceInterface } from "../../images/services/types";
import type { SearchServiceInterface } from "../../search/services/postgrest-search-service";
import type { ContentEmbeddingConcurrency } from "../../search/utils/content-embedding-concurrency";
import type { AuthServiceInterface } from "../../auth/services/auth-service";
import type { AuthAdminServiceInterface } from "../../auth/services/auth-admin-service";
import type { ContentEnrichmentServiceInterface } from "../../content-enrichment/services/content-enrichment-service";
import type { UsersServiceInterface } from "../../users/services/types";
import type { PageInteractionsServiceInterface } from "../../page-interactions/services/types";
import type { MediaTranscriptionServiceInterface } from "../../media-transcription/services/media-transcription-service";
import type { XaiSpeechToTextServiceInterface } from "../../xai/services/xai-speech-to-text-service";
import type { TwitterBotServiceInterface } from "../../twitter-bot/services/types";
import type { SharingInviteServiceInterface } from "../../sharing/services/types";
import type { BooksServiceInterface } from "../../books/services/google-books-service";
import type { PdfIngestionRunnerServiceInterface } from "../../pdf-ingestion/services/pdf-ingestion-runner-service";
import type { AutoTaggingBackfillRunnerServiceInterface } from "../../auto-tagging/types";
import type {
  MediaTranscriptionRunnerServiceInterface,
  SaveContentBulkImportRunnerServiceInterface,
} from "../../page-interactions/services/types";
import type { ProviderRuntimeServiceInterface } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import type { EmojiDataServiceInterface } from "../../emoji-data/services/emoji-data-service";
import type { BlogServiceInterface } from "../../blog/types";
import type { KindleClippingsServiceInterface } from "../../kindle-clippings/services/kindle-clippings-service";
import type { CloudFunctionServiceInterface } from "./cloud-function-service";
import type { LinkedInServiceInterface } from "../../linkedIn/types";
import type { SafeOutboundRequestServiceInterface } from "./safe-outbound-request-service";
import type { RemoteImageServiceInterface } from "../../images/services/remote-image-service";
import type { CryptoServiceInterface } from "@app/common/services/crypto";
import type { BackendSentryServiceInterface } from "../../error-handling/services/backend-sentry-service";
import type { RuntimeConfig } from "@app/common/services/runtime-config";
import type { MemexV1StoredWebHtmlServiceInterface } from "../../memex-v1-migration/utils/source";

export interface AssemblyAIServiceInterface {
  transcribeAudioFile(
    audioUrl: string,
    options: { maxDurationSeconds: number },
  ): Promise<{
    transcript: Array<{
      offset: string;
      text: string;
      duration: number;
    }>;
    transcriptText: string;
  }>;
  transcribeAudioBuffer(
    audioBuffer: Buffer,
    options: { maxDurationSeconds: number },
  ): Promise<{
    transcript: Array<{
      offset: string;
      text: string;
      duration: number;
    }>;
    transcriptText: string;
  }>;
  getTranscriptStatus(transcriptId: string): Promise<unknown>;
}

export interface BackendServicesModules extends CoreServices {
  runtimeConfig: RuntimeConfig;
  edgeRuntime: EdgeRuntimeServiceInterface;
  contentEmbeddingConcurrency: ContentEmbeddingConcurrency;
  crypto: CryptoServiceInterface;
  backendSentry: BackendSentryServiceInterface;
  xCredentialSetup: XCredentialSetupServiceInterface;
  social: SocialServiceInterface;
  images: ImagesServiceInterface;
  search: SearchServiceInterface;
  auth: AuthServiceInterface;
  authAdmin: AuthAdminServiceInterface;
  contentEnrichment: ContentEnrichmentServiceInterface;
  users: UsersServiceInterface;
  pageInteractions: PageInteractionsServiceInterface;
  memexV1Source: MemexV1StoredWebHtmlServiceInterface;
  cloudFunctions: CloudFunctionServiceInterface;
  linkedIn: LinkedInServiceInterface;
  safeOutboundRequests: SafeOutboundRequestServiceInterface;
  remoteImages: RemoteImageServiceInterface;
  blog: BlogServiceInterface;
  kindleClippings: KindleClippingsServiceInterface;
  emojiData: EmojiDataServiceInterface;
  openRouter: OpenRouterServiceInterface;
  openRouterChat: OpenRouterChatServiceInterface;
  openRouterEmbeddings: OpenRouterEmbeddingServiceInterface;
  typeSafe: TypeSafeServiceInterface;
  youtubeTranscripts: YoutubeTranscriptServiceInterface;
  youtubeChannels: YoutubeChannelServiceInterface;
  youtube: YoutubeServiceInterface;
  twitter: TwitterServiceInterface;
  xOwnKeys: XOwnKeysServiceInterface;
  facebook: FacebookServiceInterface;
  instagram: InstagramServiceInterface;
  tiktok: TiktokServiceInterface;
  rumble: RumbleServiceInterface;
  reddit: RedditServiceInterface;
  stripe: StripeServiceInterface;
  revenueCat: RevenueCatServiceInterface;
  scrapers: ScraperServiceInterface;
  airtable: AirtableServiceInterface;
  featurebase: FeaturebaseServiceInterface;
  assemblyAI: AssemblyAIServiceInterface;
  mediaTranscription: MediaTranscriptionServiceInterface;
  xaiSpeechToText: XaiSpeechToTextServiceInterface;
  twitterBot: TwitterBotServiceInterface;
  sharingInvites: SharingInviteServiceInterface;
  books: BooksServiceInterface;
  pdfIngestionRunner: PdfIngestionRunnerServiceInterface;
  autoTaggingBackfillRunner: AutoTaggingBackfillRunnerServiceInterface;
  saveContentBulkImportRunner: SaveContentBulkImportRunnerServiceInterface;
  mediaTranscriptionRunner: MediaTranscriptionRunnerServiceInterface;
  providerRuntime?: ProviderRuntimeServiceInterface;
}
