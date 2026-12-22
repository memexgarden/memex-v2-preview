import type { CoreServices } from "../types";
import type {
  OutboundRequestOptions,
  SafeOutboundBytesResponse,
  SafeOutboundResponse,
} from "../utils/outbound-request-safety";
import type { XCredentialSetupServiceInterface } from "../../twitter/services/types";
import type {
  OpenRouterChatServiceInterface,
  OpenRouterEmbeddingServiceInterface,
  OpenRouterServiceInterface,
} from "../../open-router/types";
import type { TypeSafeServiceInterface } from "../../typesafe/services/types";
import type { TwitterServiceInterface } from "../../twitter/types";
import type { XOwnKeysServiceInterface } from "../../twitter/types";
import type { FacebookServiceInterface } from "../../facebook/types";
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
import type { LinkedInServiceInterface } from "../../linkedIn/types";
import type { RemoteImageServiceInterface } from "../../images/services/remote-image-service";
import type { CryptoServiceInterface } from "@app/common/services/crypto";
import type { BackendSentryServiceInterface } from "../../error-handling/types";
import type { RuntimeConfig } from "@app/common/services/runtime-config";
import type { MemexV1StoredWebHtmlServiceInterface } from "../../memex-v1-migration/utils/source";

export interface EdgeRuntimeServiceInterface {
  getWaitUntil(): ((promise: Promise<unknown>) => void) | null;
}

export interface CloudFunctionServiceInterface {
  invoke(
    functionName: string,
    body: unknown,
    options?: { headers?: Record<string, string> },
  ): Promise<unknown>;
  callInternal<Output = unknown>(
    options: InternalCallCloudFunctionOptions,
  ): Promise<Output>;
}

export interface InternalCallCloudFunctionOptions {
  functionName: string;
  data: unknown;
  region?: string;
  includeServiceRoleAuth?: boolean;
  headers?: Record<string, string>;
}

/**
 * Sends one request hop to already-validated addresses. Runtimes that can bind
 * a connection to those addresses install one with
 * `setSafeOutboundTransport`; elsewhere `fetch` resolves the name again, and
 * only a network egress rule stops DNS rebinding.
 */
export type SafeOutboundTransport = (
  url: URL,
  init: RequestInit,
  addresses: readonly string[],
) => Promise<Response>;

export interface SafeOutboundRequestServiceInterface {
  fetchText(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Promise<SafeOutboundResponse>;
  fetchBytes(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Promise<SafeOutboundBytesResponse>;
  /**
   * Returns a `Response` whose `url` is the final hop and whose body enforces
   * the byte limit and total deadline while it is read.
   */
  fetchResponse(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Promise<Response>;
  assertAllowedDestination(
    rawUrl: string | URL,
    options?: OutboundRequestOptions,
  ): Promise<void>;
}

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
