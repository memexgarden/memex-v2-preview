import type { Effect } from "effect";
import type { PageInteractionsStorage as CommonPageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import type {
  ContentEntityRow,
  StoredEntityWithStatus,
  StoredQuotedEntity,
} from "../types";
import type {
  PdfContentEntity,
  TweetContentEntity,
  LinkedInContentEntity,
} from "@app/common/features/page-interactions/types";
import type { Database } from "@app/common/features/core/database/database.types";

export interface PageInteractionsObjectStorageInterface {
  createSignedUploadUrl(params: {
    bucket: string;
    path: string;
    upsert?: boolean;
  }): Promise<{ signedUrl: string; token: string } | null>;
  createSignedUrl(params: {
    bucket: string;
    path: string;
    expiresIn: number;
  }): Effect.Effect<string | null, unknown>;
  uploadStorageObject(params: {
    bucket: string;
    path: string;
    body: ArrayBuffer | Blob | Uint8Array;
    contentType: string;
    upsert?: boolean;
  }): Promise<void>;
}

/** The operations of the common page Storage that the backend uses. */
export type CommonPageOperations = Pick<
  CommonPageInteractionsStorage,
  | "saveUserLibraryEntry"
  | "saveUserLibraryReference"
  | "upsertContentEntityRelationship"
  | "deletePageForUser"
  | "deleteAnnotationByContentId"
  | "deleteSelectorByContentId"
  | "saveContentEntity"
  | "patchContentEntityMetadata"
  | "findOrdinaryTagsByNames"
  | "getUserLibraryEntryIdForContentId"
  | "setUserSelectorColor"
  | "updateContentEntity"
  | "patchContentEntityMediaEntry"
  | "setContentEntityMetadataStatus"
  | "findLibraryEntryId"
  | "lookupUserLibraryRowByAnyId"
  | "deleteUserLibraryLinksForContentIds"
  | "deleteRelationshipsForContentIds"
  | "deleteUserOwnedContentEntityRows"
  | "getUserOwnedSelectorIdsReferencedByAnnotation"
  | "getSearchChunkMatchContexts"
  | "getPdfSearchSnippets"
  | "findContentInUserLibraryByExternalId"
  | "createTagEntity"
  | "upsertExternalTagEntity"
  | "deleteTagEntity"
  | "updateTagEntity"
  | "getAutoTaggingRules"
  | "createAutoTaggingRuleEntity"
  | "getOrCreateSpecialTagByType"
  | "addTagRelationship"
  | "addTagToContentEntity"
  | "removeTagFromContentEntity"
  | "saveAnnotationWithRelationships"
  | "setAnnotationPrivate"
  | "getPageAnnotationsForServiceUser"
  | "getReferencesForUserLibraryEntry"
  | "getReferencedContentForUserLibraryEntry"
  | "getAnnotationRelationshipsForContentIds"
  | "getContentEntityByExternalId"
  | "getContentEntityByUserLibraryId"
  | "getYoutubeTranscriptByExternalId"
  | "getContentEntitiesByIds"
  | "getDirectContentEntitiesByIds"
  | "getTagEntities"
  | "getTagIdsByName"
  | "getAllTagEntities"
  | "resolveNamedEntityScopedContentEntityIds"
  | "loadDirectSearchAnnotationReferences"
  | "loadDirectSearchResultNoteReferences"
  | "loadSearchExtraEntities"
  | "lexicalSearch"
  | "getScopedNamedEntityIds"
  | "getNamedEntityQueryCandidates"
  | "hybridSearch"
>;

export interface PageInteractionsStorageInterface extends CommonPageOperations {
  assignContentOwnerIfUnownedOrMatching(params: {
    contentEntityId: string;
    contentType: ContentEntityRow["type"];
    publicWebScope: string;
    userId: string;
  }): Promise<boolean>;
  getContentEntityLifecycleStatus(
    contentEntityId: string,
  ): Promise<string | null>;
  getContentEntityIdentity(
    contentEntityId: string,
  ): Promise<Pick<ContentEntityRow, "id" | "type"> | null>;
  contentEntityExists(contentEntityId: string): Promise<boolean>;
  listContentEntityLookupRows(
    contentEntityIds: string[],
    signal?: AbortSignal,
  ): Promise<ContentEntityLookupRow[]>;
  getStoredContentEntity(params: {
    contentEntityId?: string;
    type?: ContentEntityRow["type"];
    externalId?: string;
  }): Promise<StoredContentEntityRow | null>;
  loadPdfContentEntity(
    contentEntityId: string,
  ): Promise<StoredEntityWithStatus<PdfContentEntity> | null>;
  loadSharedTwitterContentEntity(
    externalId: string,
  ): Promise<StoredEntityWithStatus<TweetContentEntity> | null>;
  loadStoredQuotedLinkedInPost(
    contentEntityId?: string,
  ): Promise<StoredQuotedEntity<LinkedInContentEntity> | null>;
  loadStoredQuotedTweet(
    contentEntityId?: string,
  ): Promise<StoredQuotedEntity<TweetContentEntity> | null>;
  upsertContentEntity(params: {
    row: ContentEntityInsert;
    ignoreDuplicates?: boolean;
  }): Promise<void>;
  findUserLibraryEntry(params: {
    userId: string;
    contentEntityId: string;
  }): Promise<{ id: string; content_id: string } | null>;
  listCanonicalSearchChunks(
    contentEntityId: string,
  ): Promise<Array<{ chunk_type: string; text: string }>>;
  hasActiveLibraryAutoTaggingRule(userId: string): Promise<boolean>;
  listBulkImportChildStatuses(
    parentRequestId: string,
    source: string,
  ): Promise<
    Array<Pick<ContentProcessingRequestRow, "fetch_status" | "overall_status">>
  >;
  listClaimableBulkImportItems(params: {
    sources: string[];
    limit: number;
    parentRequestId?: string;
    staleCutoff: string;
  }): Promise<QueuedContentProcessingRequestRow[]>;
  claimBulkImportItem(params: {
    requestId: string;
    userId?: string;
    sources: string[];
    staleCutoff: string;
    patch: Database["public"]["Tables"]["content_processing_requests"]["Update"];
  }): Promise<QueuedContentProcessingRequestRow | null>;
  listMediaTranscriptionRequests(params: {
    source: string;
    contentEntityId: string;
    userId?: string;
  }): Promise<MediaTranscriptionRequestStorageRow[]>;
  claimMediaTranscriptionRequest(params: {
    requestId: string;
    overallStatus: string;
    patch: Database["public"]["Tables"]["content_processing_requests"]["Update"];
    fetchAttempts: number;
    expectedUpdatedAt?: string;
  }): Promise<boolean>;
  getLatestPdfIngestionSourcePath(
    contentEntityId: string,
  ): Effect.Effect<string | null>;
  findActivePdfIngestionJobId(contentEntityId: string): Promise<string | null>;
  createPdfIngestionJob(row: PdfIngestionJobInsert): Promise<string>;
  getPdfIngestionIdentity(
    jobId: string,
  ): Promise<Pick<
    PdfIngestionJobRow,
    "content_entity_id" | "status" | "error_message" | "options"
  > | null>;
  getFailureInboxContentEntity(
    contentEntityId: string,
  ): Promise<Pick<
    ContentEntityRow,
    "id" | "type" | "external_id" | "metadata" | "lifecycle_status"
  > | null>;
  upsertFailureInboxEntry(entry: FailedUrlInboxInsert): Promise<void>;
  deleteFailureInboxEntry(params: {
    normalizedUrl: string;
    userId?: string | null;
  }): Promise<void>;
  getThreadSummarySelectorIds(params: {
    userId: string;
    threadId: string;
  }): Promise<string[]>;
}

export type ContentEntityLookupRow = Pick<
  ContentEntityRow,
  "id" | "type" | "user_id" | "external_id"
>;

export type StoredContentEntityRow = Pick<
  ContentEntityRow,
  | "id"
  | "type"
  | "external_id"
  | "user_id"
  | "metadata"
  | "lifecycle_status"
  | "created_at"
  | "updated_at"
>;

export type ContentEntityInsert =
  Database["public"]["Tables"]["content_entities"]["Insert"];

export type ContentProcessingRequestRow =
  Database["public"]["Tables"]["content_processing_requests"]["Row"];

export type QueuedContentProcessingRequestRow = Pick<
  ContentProcessingRequestRow,
  "id" | "parent_request_id" | "user_id" | "original_payload"
>;

export type MediaTranscriptionRequestStorageRow = Pick<
  ContentProcessingRequestRow,
  | "id"
  | "source"
  | "original_payload"
  | "overall_status"
  | "enrichment_status"
  | "fetch_attempts"
  | "created_at"
>;

export type PdfIngestionJobInsert =
  Database["public"]["Tables"]["pdf_ingestion_jobs"]["Insert"];

export type PdfIngestionJobRow =
  Database["public"]["Tables"]["pdf_ingestion_jobs"]["Row"];

export type FailedUrlInboxInsert =
  Database["public"]["Tables"]["user_failed_url_inbox"]["Insert"];
