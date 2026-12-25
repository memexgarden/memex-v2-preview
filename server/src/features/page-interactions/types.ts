import type { Effect } from "effect";
import type {
  AddNoteToContentInput,
  AddNoteToContentOutput,
  GetAgentReferenceContextInput,
  GetAgentReferenceContextOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  TypeSafeEvaluateOptions,
  TypeSafeEvaluation,
  TypeSafeQuestions,
} from "../typesafe/services/types";
import type { getContentProcessingBillingContext } from "../core/utils/content-processing-billing-context";
import type {
  EnrichContentInput,
  EnrichContentOutput,
} from "@app/common/features/cloud-functions/services/types";
import type { Database } from "@app/common/features/core/database/database.types";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type {
  YoutubeVideoLikeContentEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";

export const SAVE_CONTENT_BULK_IMPORT_SOURCE = "save-content-bulk-import";
export const SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE =
  "save-content-bulk-import-item";

/** Why a page retrieval failed: decides whether the paid provider may retry it. */
export type WebFetchFailureReason =
  | "not_found"
  | "gone"
  | "unauthorized"
  | "forbidden"
  | "legal_block"
  | "rate_limited"
  | "server_error"
  | "http_error"
  | "dns_not_found"
  | "timeout"
  | "connection_failed"
  | "transport_error"
  | "empty_response"
  | "not_html"
  | "login_redirect"
  | "challenge_redirect"
  | "paywall_redirect"
  | "root_redirect"
  | "content_mismatch"
  | "empty_body"
  | "missing_declared_body"
  | "still_loading"
  | "blocked"
  | "paywalled"
  | "wrong_page"
  | "uncertain"
  | "provider_unavailable"
  | "provider_failed"
  | "unknown";

// Firecrawl is paid: it cannot help with a page that does not exist, needs
// the user's own login, or is paywalled.
const PROVIDER_FALLBACK_INELIGIBLE_REASONS = new Set<WebFetchFailureReason>([
  "not_found",
  "gone",
  "unauthorized",
  "legal_block",
  "dns_not_found",
  "login_redirect",
  "paywall_redirect",
  "paywalled",
]);

function getWebFetchFailureReasonForStatus(
  status: number | undefined,
): WebFetchFailureReason {
  if (status === undefined) return "unknown";
  if (status === 404) return "not_found";
  if (status === 410) return "gone";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 429) return "rate_limited";
  if (status === 451) return "legal_block";
  if (status >= 500) return "server_error";
  return "http_error";
}

/** A metadata write found no row for its content, for example after a delete. */
export class ContentEntityMissingError extends Error {
  constructor(readonly contentEntityId: string) {
    super(`Content entity not found for id ${contentEntityId}`);
    this.name = "ContentEntityMissingError";
  }
}

export class WebFetchFailedError extends Error {
  readonly code = "WEB_FETCH_FAILED";
  readonly reasonCode: WebFetchFailureReason;
  readonly providerFallbackEligible: boolean;

  constructor(
    message: string,
    public readonly status?: number,
    public readonly source: "origin" | "provider" | "unknown" = "unknown",
    options: {
      reasonCode?: WebFetchFailureReason;
      providerFallbackEligible?: boolean;
    } = {},
  ) {
    super(message);
    this.name = "WebFetchFailedError";
    this.reasonCode =
      options.reasonCode ?? getWebFetchFailureReasonForStatus(status);
    this.providerFallbackEligible =
      options.providerFallbackEligible ??
      !PROVIDER_FALLBACK_INELIGIBLE_REASONS.has(this.reasonCode);
  }
}

export type FetchedPublicUrlContent = {
  url: string;
  bytes: Uint8Array;
  status?: number;
  contentType?: string;
  contentDisposition?: string;
  xRobotsTag?: string;
  html?: string;
  title?: string;
  description?: string;
  image_url?: string;
  favicon_url?: string;
  published_at?: number;
};

export type SaveContentPreparation = Pick<
  import("./logic/save-content-preparation-logic").SaveContentPreparationLogic,
  | "applyPublicWebDetectionForTypedSave"
  | "applyRequestedSaveTagsToContentEntity"
  | "completeAutoTaggingSkippedIfNoActiveRules"
  | "hasCompleteSocialIdentitySearchChunks"
  | "hasCompleteTwitterProfileSearchChunks"
  | "hasUsableFetchedAutoTaggingContent"
  | "hydrateWebEntityForSave"
  | "initializePdfContentForSave"
>;

export type SaveContentSharing = Pick<
  import("./logic/save-content-sharing-logic").SaveContentSharingLogic,
  "ensurePublicSharedGrantForSaveRequest"
>;

export type AsyncFailureInbox = Pick<
  import("./logic/async-failure-inbox-logic").AsyncFailureInboxLogic,
  "clearAsyncIngestionFailure" | "recordAsyncIngestionFailure"
>;

export type UrlSavePreparation = Pick<
  import("./logic/build-save-payload-from-url-input-logic").BuildSavePayloadFromUrlInputLogic,
  "buildSavePayloadFromUrlInput"
>;

export type EnrichContentInvocation = (
  input: EnrichContentInput,
) => Promise<EnrichContentOutput | null>;

export type SaveContentEnrichmentInput = {
  contentEntityId: string;
  contentType: string;
  reason: "insert" | "update";
  waitForEnrichment?: boolean;
  waitForIndexing?: boolean;
  deferIndexing?: boolean;
  deferProcessingStageCompletion?: boolean;
  skipMediaTranscription?: boolean;
  skipBilling?: boolean;
  provider?: EnrichContentInput["provider"];
  bestEffort?: boolean;
  maxAttempts?: number;
  processingRequestId?: string;
  takeId?: string;
};

export type SaveContentEnrichment = Pick<
  import("./logic/save-content-enrichment-logic").SaveContentEnrichmentLogic,
  | "ensureContentEntityRequiredEnrichment"
  | "hydrateMediaRangeSelectorForSave"
  | "invokeEnrichContentFunction"
>;

export {
  MEDIA_TRANSCRIPTION_SOURCE,
  getMediaTranscriptionPayloadMetadata,
  sortMediaTranscriptionRows,
  type MediaTranscriptionPayloadMetadata,
} from "./utils/media-transcription-processing-queue";

export type MediaTranscriptionQueueCreateRequest = (params: {
  userId: string | null;
  payload: unknown;
  source: string;
  parentRequestId?: string;
  contentEntityId: string;
  contentType: string;
  status: "queued";
  resultPayload: Record<string, unknown>;
}) => Promise<{ id: string }>;

export type MediaTranscriptionQueue = Pick<
  import("./logic/media-transcription-queue-logic").MediaTranscriptionQueueLogic,
  "ensureMediaTranscriptionProcessingRequests"
>;

export type PageRetrievalRequest = {
  url: string;
  browserHtml?: string;
  title?: string;
  userId: string | null;
  processingRequestId?: string;
  billingContext: ReturnType<typeof getContentProcessingBillingContext>;
  loadStoredPersonalCopy?: (
    error: WebFetchFailedError,
  ) => Effect.Effect<{ html: string; sourceId: string } | null, unknown>;
};

export type PageRetrievalEvaluation = <const Q extends TypeSafeQuestions>(
  options: TypeSafeEvaluateOptions<Q>,
  billingContext: PageRetrievalRequest["billingContext"],
) => Promise<TypeSafeEvaluation<Q>>;

export type PageContentRetrieval = Pick<
  import("./logic/page-content-retrieval-logic").PageContentRetrievalLogic,
  "retrieve"
>;

export type ContentEntityPersistence = Pick<
  import("./logic/content-entity-persistence-logic").ContentEntityPersistenceLogic,
  "saveContentEntity" | "patchContentEntityMetadata"
>;

export interface PageInteractionsLogicInterface {
  addNoteToContent(
    input: AddNoteToContentInput,
  ): Promise<AddNoteToContentOutput>;
}

export interface GetAgentReferenceContextLogicInterface {
  execute(
    input: GetAgentReferenceContextInput,
  ): Effect.Effect<GetAgentReferenceContextOutput, unknown>;
}

export type ContentEntityRow =
  Database["public"]["Tables"]["content_entities"]["Row"];

export type StoredEntityWithStatus<T> = T & { status?: string };

export type StoredQuotedEntity<T> = StoredEntityWithStatus<T> & {
  external_id: ContentEntityRow["external_id"];
};

export type EnrichContentOperations = {
  invokeEnrichContentFunction: (
    params: SaveContentEnrichmentInput & { deps: FunctionHandlerDeps },
  ) => Effect.Effect<EnrichContentOutput | null, unknown>;
};

export type PageContentOperations = {
  resolveMediaRangeTextFromYoutubeEntity: (params: {
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined;
    startTime?: number | null;
    endTime?: number | null;
    maxSegments?: number;
  }) => string | null;
  normalizeWebContentEntitiesForResponse: <T extends ContentEntity>(
    entities: T[],
    options?: NormalizeWebContentEntityOptions,
  ) => Promise<T[]>;
};

export type NormalizeWebContentEntityOptions = {
  includeHtml?: boolean;
  includeFullText?: boolean;
};
