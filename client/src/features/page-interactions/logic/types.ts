import type { ContentProcessingTranscriptionProgress } from "@app/common/features/media-transcription/types";
import type { RpcCallOptions } from "@/features/web-extension-rpc/types";
import type {
  AnnotationEntity,
  AutoTaggingRuleEntity,
  ChatThreadsForContentIdResult,
  ContentEntity,
  ContentReferences,
  ContentType,
  PdfDocumentPage,
  TagEntity,
  RedditContentEntity,
  SelectorEntity,
  FailedUrlInboxEntry,
  ContentProcessingAiConnectionUnavailable,
} from "@app/common/features/page-interactions/types";
import type {
  FacebookReelSaveType,
  TikTokSaveType,
  YoutubeShortsSaveType,
} from "@app/common/features/content-tags/types";
import type {
  EnqueueAutoTaggingBackfillInput,
  EnqueueAutoTaggingBackfillOutput,
  GetAutoTaggingBackfillEstimateInput,
  GetAutoTaggingBackfillEstimateOutput,
  ListAutoTaggingBackfillQueueInput,
  ListAutoTaggingBackfillQueueOutput,
} from "@app/common/features/auto-tagging/types";
import type {
  GetSaveContentBulkImportProgressInput,
  GetSaveContentBulkImportProgressOutput,
  SaveContentBatchInput,
  SaveContentBatchOutput,
  SaveContentBatchResult,
  SaveContentItemInput,
  SaveContentOutput,
  SaveContentReceiptInput,
  SaveContentReceiptOutput,
  SaveContentUnsavedReference,
  AddNoteToContentInput,
  AddNoteToContentOutput,
  PdfSourceStorageReference,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  CurrentWindowTabImportPreview,
  ContentProcessingOverallStatus,
  ContentProcessingStageStatus,
} from "../services/types";
import type { RemotelyCallableInterface as BackgroundModuleRemoteInterface } from "@/features/core/utils/rpc/types";
import type { StorageChanges } from "@app/common/features/core/database/types";
import type { SearchChunkContext } from "@app/common/features/cloud-functions/services/types";
import type { GetUserProfilesByIdsOutput } from "@app/common/features/users/handlers/types";

export type CurrentWindowTabImportOutput = SaveContentBatchOutput & {
  acceptedTabIds: number[];
};

export type SaveContentForCurrentAccount = SaveContentItemInput & {
  expectedUserId?: string;
};

export type SaveContentReceiptForCurrentAccount = SaveContentReceiptInput & {
  expectedUserId?: string;
};

export type SaveContentBatchForCurrentAccount = SaveContentBatchInput & {
  expectedUserId?: string;
};

export type PageInteractionsEvent =
  | { type: "pageInfo"; message: string }
  | { type: "tags"; message: string }
  | { type: "tagsStorageChanges"; changes: StorageChanges<TagEntity> }
  | { type: "entityCreated"; entity: ContentEntity }
  | { type: "entityUpdated"; entity: ContentEntity }
  | { type: "entityDeleted"; entityId: string }
  /** The database changed these content entities of the user. */
  | { type: "contentEntitiesChanged"; entityIds: string[] }
  /** Content changes were missed: reload everything shown. */
  | { type: "contentEntitiesResyncRequired" }
  /** Queued saves were sent again, so the failed saves may have changed. */
  | { type: "queuedSavesReplayed" }
  | {
      type: "contentProcessingRealtimeChanged";
      subscriptionId: string;
      jobId: string;
      contentEntityId: string | null;
      fetchStatus: ContentProcessingStageStatus;
      enrichmentStatus: ContentProcessingStageStatus;
      indexingStatus: ContentProcessingStageStatus;
      autoTaggingStatus: ContentProcessingStageStatus;
      overallStatus: ContentProcessingOverallStatus;
    }
  | {
      type: "contentProcessingRealtimeReady";
      subscriptionId: string;
      jobId: string;
    }
  | {
      type: "contentProcessingRealtimeError";
      subscriptionId: string;
      jobId: string;
      errorMessage: string;
    }
  | {
      type: "contentProcessingTranscriptionProgressChanged";
      subscriptionId: string;
      jobId: string;
    };

export type SavedContentEntityWithJob = ContentEntity & {
  entities?: ContentEntity[];
  jobId?: string;
};

export interface ContentEntityTags {
  tagIds: string[];
  tagRatings: Record<string, number | null>;
}

export interface PageInteractionsBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<PageInteractionsEvent> {
  subscribeToContentProcessingRealtime(
    params: {
      subscriptionId: string;
      jobId: string;
    },
    options?: RpcCallOptions,
  ): Promise<void>;
  unsubscribeFromContentProcessingRealtime(params: {
    subscriptionId: string;
  }): Promise<void>;
  /**
   * Emits `contentEntitiesChanged` and `contentEntitiesResyncRequired` for
   * the signed-in user while any subscription is open.
   */
  subscribeToContentChanges(
    params: { subscriptionId: string },
    options?: RpcCallOptions,
  ): Promise<void>;
  unsubscribeFromContentChanges(params: {
    subscriptionId: string;
  }): Promise<void>;
  saveCurrentPage(options?: {
    waitForEnrichment?: boolean;
    expectedUserId?: string;
  }): Promise<ContentEntity>;
  getCurrentWindowTabImportPreview(): Promise<CurrentWindowTabImportPreview>;
  saveCurrentWindowTabs(params: {
    tabIds: number[];
    tagNames?: string[];
  }): Promise<CurrentWindowTabImportOutput>;
  saveTweetFromFeed(params: {
    url: string;
    saveType: "like" | "retweet" | "bookmark";
    /** The account that started the save. */
    expectedUserId?: string;
  }): Promise<SaveContentReceiptOutput>;
  saveTikTokFromFeed(params: {
    url: string;
    saveType: TikTokSaveType;
    expectedUserId?: string;
  }): Promise<SaveContentReceiptOutput>;
  saveYoutubeShortFromFeed(params: {
    url: string;
    saveType: YoutubeShortsSaveType;
    expectedUserId?: string;
  }): Promise<SaveContentReceiptOutput>;
  saveFacebookReelFromFeed(params: {
    url: string;
    saveType: FacebookReelSaveType;
    expectedUserId?: string;
  }): Promise<ContentEntity>;
  setBadgeText(text: string, context?: { tabId?: number }): Promise<void>;
  getHtmlFromContentEntity(contentId: string): Promise<string | undefined>;
  createAnnotation(
    annotation: Pick<AnnotationEntity, "id" | "type" | "content">,
    targetContentId?: string,
  ): Promise<{ id: string }>;
  createNewTag(params: {
    id?: string;
    tagName: string;
    expectedUserId?: string;
  }): Promise<{ tagId: string }>;
  renameTag(params: {
    tagId: string;
    name: string;
    expectedUserId?: string;
  }): Promise<void>;
  deleteTag(params: { tagId: string; expectedUserId?: string }): Promise<void>;
  updateTag(params: {
    tagId: string;
    data: Partial<Omit<TagEntity, "id" | "created_at">>;
    expectedUserId?: string;
  }): Promise<void>;
  getAutoTaggingRules(): Promise<AutoTaggingRuleEntity[]>;
  getAutoTaggingRulesForTagIds(params: {
    tagIds: string[];
  }): Promise<AutoTaggingRuleEntity[]>;
  createAutoTaggingRule(params: {
    data: {
      tag_id?: string;
      add_tag_ids?: string[];
      enabled?: boolean;
      text_queries?: string[];
      ai_prompt?: string | null;
      content_types?: AutoTaggingRuleEntity["content_types"];
      condition_expression?: AutoTaggingRuleEntity["condition_expression"];
    };
    expectedUserId?: string;
  }): Promise<{ ruleId: string }>;
  updateAutoTaggingRule(params: {
    ruleId: string;
    data: Partial<
      Pick<
        AutoTaggingRuleEntity,
        | "enabled"
        | "tag_id"
        | "add_tag_ids"
        | "text_queries"
        | "ai_prompt"
        | "content_types"
        | "condition_expression"
      >
    >;
    expectedUserId?: string;
  }): Promise<void>;
  deleteAutoTaggingRule(params: {
    ruleId: string;
    expectedUserId?: string;
  }): Promise<void>;
  getAutoTaggingBackfillEstimate(
    params: GetAutoTaggingBackfillEstimateInput,
  ): Promise<GetAutoTaggingBackfillEstimateOutput>;
  enqueueAutoTaggingBackfill(
    params: EnqueueAutoTaggingBackfillInput & { expectedUserId?: string },
  ): Promise<EnqueueAutoTaggingBackfillOutput>;
  listAutoTaggingBackfillQueue(
    params?: ListAutoTaggingBackfillQueueInput,
  ): Promise<ListAutoTaggingBackfillQueueOutput>;
  /** Gives the stored tag. Its ID differs if the account has the name already. */
  addTagRelationship(params: {
    contentEntityId?: string;
    tagId?: string;
    name?: string;
    url?: string;
    externalId?: ContentEntity["external_id"];
    savedId?: string;
    contentType?: ContentType;
    startSaveIfMissing?: boolean;
    expectedUserId?: string;
  }): Promise<{ tagId: string } | void>;
  removeTagFromContentEntity(params: {
    contentId: string;
    tagId: string;
    expectedUserId?: string;
  }): Promise<void>;
  saveContentEntityToUserLibrary(params: {
    contentId: string;
    expectedUserId?: string;
  }): Promise<ContentEntity>;
  uploadPdfSourceForIngestion(params: {
    sourceFileName?: string;
    bytes: Uint8Array;
    /** The upload is refused for another account. */
    expectedUserId?: string;
  }): Promise<PdfSourceStorageReference>;
  patchContentEntityMetadata(params: {
    contentEntityId: string;
    patch: Record<string, unknown>;
  }): Promise<void>;
  deleteAnnotation(params: {
    annotationContentId: string;
    expectedUserId?: string;
  }): Promise<void>;
  deleteSelector(params: {
    selectorContentId: string;
    expectedUserId?: string;
  }): Promise<void>;
  updateAnnotation(params: {
    annotationContentId: string;
    updates: Partial<Omit<AnnotationEntity, "created_at" | "updated_at">>;
  }): Promise<void>;
  indexAnnotation(params: { annotationContentId: string }): Promise<void>;
  deletePage(params: {
    pageId: string;
    expectedUserId?: string;
  }): Promise<void>;
  getPersonalPageStatus(
    params: {
      externalId: string;
      normalizedUrl: string;
    },
    options?: RpcCallOptions,
  ): Promise<
    | { page: ContentEntity; unsaved: false; noteCount: number }
    | { page: null; unsaved: true; noteCount: 0 }
  >;
  getContentInfoByExternalId(params: {
    externalId: string;
    normalizedUrl?: string;
  }): Promise<{ page: ContentEntity | null; unsaved: boolean }>;
  getPageTags(params: { contentId: string }): Promise<string[]>;
  getTagsForContentIds(params: {
    contentIds: string[];
  }): Promise<Record<string, ContentEntityTags>>;
  getReferencesForContentId(params: {
    contentId: string;
    contentIds?: string[];
    publicNoteId?: string;
    publicToken?: string;
    sharedResourceId?: string;
    mode?: "content-notes" | "annotation-relationships";
    noteAuthorScope?: "own" | "shared" | "all";
    includeRelationships?: boolean;
  }): Promise<ContentReferences>;
  getAnnotationRepliesForContentId(params: {
    contentId: string;
  }): Promise<ContentReferences>;
  getReferencedContentForContentId(
    params: {
      contentId: string;
      publicNoteId?: string;
      publicToken?: string;
      sharedResourceId?: string;
    },
    options?: RpcCallOptions,
  ): Promise<ContentReferences>;
  getUserProfilesByIds(params: {
    userIds: string[];
  }): Promise<GetUserProfilesByIdsOutput>;
  createReferenceBetweenContentEntities(params: {
    sourceContentId: string;
    targetContentId: string;
  }): Promise<{ id: string }>;
  getChatThreadsForContentId(params: {
    contentId: string;
  }): Promise<ChatThreadsForContentIdResult>;

  createPageFromData(params: {
    data: Partial<ContentEntity> & { url: string };
    html?: string;
    failureFallbackSource?: FailedUrlInboxEntry["source"];
    expectedUserId?: string;
  }): Promise<ContentEntity>;
  saveContentEntity(
    params: SaveContentReceiptForCurrentAccount,
  ): Promise<SaveContentReceiptOutput>;
  saveContentEntity(
    params: SaveContentForCurrentAccount,
    options?: RpcCallOptions,
  ): Promise<SavedContentEntityWithJob>;
  saveContentEntityBatch(
    params: SaveContentBatchForCurrentAccount,
  ): Promise<SaveContentBatchOutput>;
  addNoteToContent(
    params: AddNoteToContentInput,
  ): Promise<AddNoteToContentOutput>;
  getSaveContentBulkImportProgress(
    params: GetSaveContentBulkImportProgressInput,
  ): Promise<GetSaveContentBulkImportProgressOutput>;
  getContentProcessingTranscriptionProgress(params: {
    jobId: string;
  }): Promise<ContentProcessingTranscriptionProgress | null>;
  /**
   * The newest job of the current user, created at or after `createdAfter`
   * (ISO time), that is still enriching this content entity.
   */
  getActiveContentProcessingJobIdForContentEntity(params: {
    contentEntityId: string;
    createdAfter: string;
  }): Promise<string | null>;
  getContentProcessingJobStatus(
    params: { jobId: string },
    options?: RpcCallOptions,
  ): Promise<{
    jobId: string;
    currentStage: string;
    overallStatus: "queued" | "running" | "completed" | "failed";
    fetchStatus: "pending" | "running" | "completed" | "failed" | "skipped";
    enrichmentStatus:
      "pending" | "running" | "completed" | "failed" | "skipped";
    indexingStatus: "pending" | "running" | "completed" | "failed" | "skipped";
    autoTaggingStatus:
      "pending" | "running" | "completed" | "failed" | "skipped";
    contentEntityId?: string;
    error?: string;
    /** Set on a finished job whose auto-tagging or summary could not use an AI connection. */
    aiConnectionUnavailable?: ContentProcessingAiConnectionUnavailable[];
  } | null>;
  getPdfSearchSnippets(params: {
    contentIds: string[];
    query?: string;
    limitPerContent?: number;
    snippetLength?: number;
  }): Promise<
    Record<
      string,
      Array<{
        pageNumber: number;
        text: string;
      }>
    >
  >;
  getPdfDocumentData(
    params: {
      contentId: string;
      publicToken?: string;
      sharedResourceId?: string;
    },
    options?: RpcCallOptions,
  ): Promise<{
    entity: ContentEntity | null;
    pages: PdfDocumentPage[];
  }>;
  getPdfViewerSourceUrl(
    params: {
      contentId: string;
      publicToken?: string;
      sharedResourceId?: string;
    },
    options?: RpcCallOptions,
  ): Promise<{ sourceUrl: string | null }>;
  fetchPdfBytesByUrl(params: { url: string }): Promise<{
    pdfBase64: string;
    sourceUrl: string;
    sourceFileName?: string;
  }>;

  openPageAndScrollToSelector(params: {
    contentId: string;
    selectorId: string;
    threadId?: string;
  }): Promise<void>;
  /** Opens the page in a new tab with the in-page sidebar open on its notes. */
  openPageWithSidebar(params: { url: string }): Promise<void>;
  generateContentId(): Promise<string>;
  getContentEntities(
    params: {
      contentIds: string[];
      includeHtml?: boolean;
      includeTranscript?: boolean;
      includeSelectors?: boolean;
      publicNoteId?: string;
      publicToken?: string;
      sharedResourceId?: string;
    },
    options?: RpcCallOptions,
  ): Promise<ContentEntity[]>;
  getCurrentUserLibraryEntryIdForContentId(params: {
    contentEntityId: string;
  }): Promise<string | null>;
  getCurrentUserContentIdForLibraryEntryId(params: {
    libraryEntryId: string;
  }): Promise<string | null>;
  getPreferredSummaryChunkContext(
    params: {
      contentEntityId: string;
    },
    options?: RpcCallOptions,
  ): Promise<SearchChunkContext | null>;
  getTagEntities(params: { tag_ids: string[] }): Promise<TagEntity[]>;
  generateTagId(): Promise<string>;
  getAllTagEntities(): Promise<TagEntity[]>;
  openHelpPage(): Promise<void>;
  saveSelector(params: {
    selector: SelectorEntity;
    sourceContentId?: string;
  }): Promise<void>;
  saveSelectors(params: {
    selectors: Array<{
      selector: SelectorEntity;
      sourceContentId?: string;
    }>;
  }): Promise<SaveContentBatchResult[]>;
  updateSelector(params: {
    selector: SelectorEntity;
    changedFields?: readonly string[];
    expectedUserId?: string;
  }): Promise<void>;
  saveContentEntity(entity: ContentEntity): Promise<SavedContentEntityWithJob>;
  saveAnnotationWithRelationships(params: {
    expectedUserId?: string;
    draftSavedAt?: number;
    retrySavedAt?: number;
    annotationId: string;
    annotationMetadata: Record<string, unknown>;
    relatedContentIds?: string[];
    sourceContentExternalId?: string;
    unsavedReferences?: SaveContentUnsavedReference[];
    publicToken?: string;
    sharedResourceId?: string;
    tag_ids: string[];
    isUpdate: boolean;
  }): Promise<SaveContentOutput | SaveContentReceiptOutput | void>;
  setAnnotationPrivate(params: {
    annotationId: string;
    isPrivate: boolean;
    expectedUserId?: string;
  }): Promise<void>;
  getSelectorsByEntityIds(params: {
    entityIds: string[];
  }): Promise<Record<string, Record<string, SelectorEntity>>>;
  getGlobalSelectorsForExternalId(params: {
    externalId: string;
  }): Promise<SelectorEntity[]>;
  listFailedUrlInboxEntries(): Promise<FailedUrlInboxEntry[]>;
  upsertFailedUrlInboxEntry(params: {
    url: string;
    normalized_url: string;
    content_type: FailedUrlInboxEntry["content_type"];
    source: FailedUrlInboxEntry["source"];
    failure_code?: string;
    failure_message: string;
    expectedUserId?: string;
  }): Promise<FailedUrlInboxEntry>;
  deleteFailedUrlInboxEntry(params: {
    id: string;
    expectedUserId?: string;
  }): Promise<void>;
  deleteFailedUrlInboxEntryByNormalizedUrl(params: {
    normalizedUrl: string;
    expectedUserId?: string;
  }): Promise<void>;
  discardQueuedPageSaves(params: {
    normalizedUrl: string;
    expectedUserId?: string;
  }): Promise<void>;
  retryFailedUrlInboxEntry(params: { id: string }): Promise<ContentEntity>;
}

export interface PageInteractionsBackgroundState {
  lastNotifiedUrls: Map<number, string>;
}
