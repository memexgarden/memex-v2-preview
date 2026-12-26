import type { Effect } from "effect";
import type { PageInteractionsStorage as CommonPageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import type {
  ContentEntityRow,
  StoredEntityWithStatus,
  StoredQuotedEntity,
} from "../types";
import type {
  TagEntity,
  TweetContentEntity,
  LinkedInContentEntity,
} from "@app/common/features/page-interactions/types";
import type { Database } from "@app/common/features/core/database/database.types";
import type { BackendDatabaseClient } from "../../core/database/database";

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
  | "upsertExternalTagEntity"
  | "deleteTagEntity"
  | "updateTagEntity"
  | "getAutoTaggingRules"
  | "createAutoTaggingRuleEntity"
  | "getOrCreateSpecialTagByType"
  | "addTagRelationship"
  | "addTagToContentEntity"
  | "removeTagFromContentEntity"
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

type CommonSaveAnnotation =
  CommonPageInteractionsStorage["saveAnnotationWithRelationships"];

/** The save that all runtimes use, on the given client. */
export type SaveAnnotation = (
  db: BackendDatabaseClient,
  ...args: Parameters<CommonSaveAnnotation>
) => ReturnType<CommonSaveAnnotation>;

export type SaveAnnotationParams = Parameters<CommonSaveAnnotation>[0] & {
  /** Pages of a linked text segment that the user cannot open. */
  closedPageIds: string[];
};

export type SegmentPages = { segmentId: string; pageIds: string[] };

/** The operations that the backend Storage offers as Effects. */
export type CommonPageLookups = Pick<
  CommonPageInteractionsStorage,
  "createTagEntity" | "lookupContentEntityIdForSave"
>;

export interface PageInteractionsStorageInterface extends CommonPageOperations {
  lookupContentEntityIdForSave(
    ...args: Parameters<CommonPageLookups["lookupContentEntityIdForSave"]>
  ): Effect.Effect<string | null, unknown>;
  findOrdinaryTagsByNames(
    userId: string,
    names: string[],
  ): Effect.Effect<Map<string, TagEntity>, unknown>;
  createTagEntity(
    tag: TagEntity,
    userId: string,
  ): Effect.Effect<{ id: string }, unknown>;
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
  ): Effect.Effect<ContentEntityLookupRow[], unknown>;
  /** The rows that a user owns for one item, the oldest first. */
  listOwnedContentRows(params: {
    type: ContentEntityRow["type"];
    externalId: string;
    userId: string;
  }): Effect.Effect<{ id: string; isInLibrary: boolean }[], unknown>;
  getStoredContentEntity(params: {
    contentEntityId?: string;
    type?: ContentEntityRow["type"];
    externalId?: string;
  }): Promise<StoredContentEntityRow | null>;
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
  /** The library entry with this ID, of any account. */
  getLibraryEntryById(
    libraryEntryId: string,
  ): Effect.Effect<{ user_id: string; content_id: string } | null, unknown>;
  listCanonicalSearchChunks(
    contentEntityId: string,
  ): Promise<Array<{ chunk_type: string; text: string }>>;
  hasActiveLibraryAutoTaggingRule(userId: string): Promise<boolean>;
  listBulkImportChildStatuses(
    parentRequestId: string,
    source: string,
  ): Effect.Effect<
    Array<Pick<ContentProcessingRequestRow, "fetch_status" | "overall_status">>,
    unknown
  >;
  failQueuedBulkImportItems(params: {
    parentRequestId: string;
    source: string;
    message: string;
  }): Effect.Effect<void, unknown>;
  listMediaTranscriptionRequests(params: {
    source: string;
    contentEntityId: string;
    userId?: string;
  }): Promise<MediaTranscriptionRequestStorageRow[]>;
  getLatestPdfIngestionSourcePath(
    contentEntityId: string,
  ): Effect.Effect<string | null>;
  hasUnfinishedPdfIngestionJob(
    contentEntityId: string,
  ): Effect.Effect<boolean, unknown>;
  getFailureInboxContentEntity(
    contentEntityId: string,
  ): Effect.Effect<
    Pick<
      ContentEntityRow,
      "id" | "type" | "external_id" | "metadata" | "lifecycle_status"
    > | null,
    unknown
  >;
  upsertFailureInboxEntry(
    entry: FailedUrlInboxInsert,
  ): Effect.Effect<void, unknown>;
  deleteFailureInboxEntry(params: {
    normalizedUrl: string;
    userId?: string | null;
  }): Effect.Effect<void, unknown>;
  getThreadSummarySelectorIds(params: {
    userId: string;
    threadId: string;
  }): Effect.Effect<string[], unknown>;
  /**
   * The items that the user can open: own items, items without an owner, the
   * library, shared items and items of shared views. A view with a text query
   * gives no access here, because only the search index knows its items. See
   * `isShownInSharedKeywordView`.
   */
  listAccessibleContentIds(params: {
    userId: string;
    contentIds: string[];
  }): Effect.Effect<string[], unknown>;
  saveAnnotationWithRelationships(
    params: SaveAnnotationParams,
  ): Effect.Effect<void, unknown>;
  listSegmentPages(params: {
    userId: string;
    referenceIds: string[];
  }): Effect.Effect<SegmentPages[], unknown>;
  listNoteTagViews(
    userId: string,
  ): Effect.Effect<
    Pick<
      Database["public"]["Tables"]["views"]["Row"],
      "id" | "user_id" | "scope"
    >[],
    unknown
  >;
  hasNoteTagWriter(params: {
    userId: string;
    viewIds: string[];
  }): Effect.Effect<boolean, unknown>;
  listLinkedContentIds(sourceId: string): Effect.Effect<string[], unknown>;
  listNotesThatLinkTo(
    contentEntityId: string,
  ): Effect.Effect<
    Array<{ user_id: string | null; private: boolean }>,
    unknown
  >;
  saveSelectorTarget(params: {
    selectorId: string;
    targetId: string;
  }): Effect.Effect<void, unknown>;
  listSelectorTargets(
    selectorId: string,
  ): Effect.Effect<SelectorTargetLink[], unknown>;
  isInSeveralLibraries(
    contentEntityId: string,
  ): Effect.Effect<boolean, unknown>;
  deleteSelectorTargets(params: {
    linkIds: string[];
    savedBefore: string;
  }): Effect.Effect<void, unknown>;
}

type SelectorTargetLink = { id: string; created_at: string };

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

export type FailedUrlInboxInsert =
  Database["public"]["Tables"]["user_failed_url_inbox"]["Insert"];
