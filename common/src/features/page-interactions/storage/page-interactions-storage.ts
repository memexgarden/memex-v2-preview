import type { Effect } from "effect";
import { getPersonalPageStatusEffect } from "./personal-page-status";
import type {
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { SearchRetrievalExecutor } from "../types";
import type {
  CreateParams,
  CommonStorageModuleDeps,
} from "@app/common/storage/types";
import type { CommonDataClient } from "@app/common/storage/database-client-types";
import { generateUUID } from "../../../utils/generate-uuid";
import { asContentEntity } from "../utils/content-entity-row-normalization";
import { getUserId } from "../utils/get-user-id";
import {
  lookupUserLibraryRowByAnyId,
  resolveContentEntityIdForUser,
  findLibraryEntryId,
  findContentEntityId,
  getUserLibraryEntryIdForContentId,
  getUserContentIdForLibraryEntryId,
} from "./library-entry-lookup-storage";
import {
  getNamedEntityFilterOptions,
  getWebDomainFilterOptions,
  getContentIdsForNamedEntityFilter,
  getNamedEntityAssociationsForContent,
  submitNamedEntityFeedback,
  resolveNamedEntityScopedContentEntityIds,
} from "./named-entity-storage";
import {
  getCanonicalTagsForContentIds,
  getContentEntitiesByIds,
  getDirectContentEntitiesByIds,
  getNonPrivateContentEntitiesByIds,
} from "./content-entity-query-storage";
import {
  findOrdinaryTagByName,
  findOrdinaryTagsByNames,
  createTagEntity,
  upsertExternalTagEntity,
  deleteTagEntity,
  updateTagEntity,
} from "./tag-storage";
import {
  getSpecialTagByType,
  getOrCreateSpecialTagByType,
  getSpecialTagTypeMapByIds,
  getTagEntities,
  getTagIdsByName,
  getAllTagsSortedByLastUsed,
  getAllTagEntities,
  getPageTagsByLibraryId,
} from "./tag-query-storage";
import {
  addTagRelationship,
  addTagToContentEntity,
  addTagToLibraryEntry,
  removeTagFromContentEntity,
  removeTagFromLibraryEntry,
  deleteTagRelationship,
} from "./tag-relationship-storage";
import {
  getAutoTaggingRules,
  getAutoTaggingRulesForTagIds,
  createAutoTaggingRuleEntity,
  updateAutoTaggingRuleEntity,
  deleteAutoTaggingRuleEntity,
} from "./auto-tagging-rule-storage";
import {
  findPageEntityByNormalizedUrl,
  findPageEntityByExternalId,
  findPdfContentEntityIdByFingerprint,
  findContentInUserLibraryByExternalId,
  getPageInfo,
} from "./external-id-lookup-storage";
import {
  getContentEntities,
  getLatestContentEntities,
  listContentEntitiesForChunkBackfill,
  getContentEntityByExternalId,
  getContentEntityByUserLibraryId,
  getYoutubeTranscriptByExternalId,
} from "./content-entity-listing-storage";
import {
  createContentEntity,
  getContentEntityOwnershipForSave,
  lookupContentEntityIdForSave,
  updateContentEntityMetadataRecord,
  createUserLibraryEntry,
  updateContentEntity,
  getContentEntityMetadataForPatch,
  updateContentEntityMetadataPatch,
  patchContentEntityMediaEntry,
  setContentEntityMetadataStatus,
  upsertContentEntityRelationshipRow,
} from "./content-entity-write-storage";
import {
  upsertSelectorRecord,
  updateSelectorRecord,
  setUserSelectorColor,
  deleteSelectorOutgoingRelationships,
  writeSelectorTargetRelationship,
  selectorToMetadata,
  getGlobalSelectorsForExternalId,
  getSelectorsByEntityIds,
} from "./selector-storage";
import {
  getUserOwnedAnnotationIdsForPage,
  getUserOwnedSelectorIdsForDeletedAnnotations,
  deleteUserLibraryLinksForContentIds,
  deleteRelationshipsForContentIds,
  deleteRelationshipsBySourceId,
  deleteRelationshipsByTargetId,
  deleteUserOwnedContentEntityRows,
  deletePageContentAndLibraryLink,
  getUserOwnedSelectorIdsReferencedByAnnotation,
  getSelectorIdsWithNoNonAnchorReferences,
} from "./content-deletion-storage";
import {
  getSearchChunkContexts,
  getSearchChunkMatchContexts,
  getPreferredSummaryChunkContext,
} from "./search-chunk-context-storage";
import { getAgentSourceContentBlocks } from "./agent-source-storage";
import {
  savePdfDocumentData,
  getPdfDocumentData,
  getPdfSearchSnippets,
} from "./pdf-document-storage";
import {
  listFailedUrlInboxEntries,
  upsertFailedUrlInboxEntry,
  deleteFailedUrlInboxEntry,
  deleteFailedUrlInboxEntryByNormalizedUrl,
  getFailedUrlInboxEntrySavePayload,
} from "./failed-url-inbox-storage";
import {
  getSaveContentBulkImportProgress,
  getActiveContentProcessingRequestIdForContentEntity,
  getContentProcessingAiConnectionUnavailable,
  getContentProcessingWaitStatus,
  getContentProcessingTranscriptionProgress,
} from "./content-processing-status-storage";
import {
  getCurrentUserPageAnnotations,
  getPageAnnotationsForServiceUser,
  getSocialPageAnnotations,
  getAnnotationRelationshipContext,
} from "./page-annotation-storage";
import {
  getNotesWithReferencesForLibraryEntry,
  getAnnotationRepliesForLibraryEntry,
} from "./library-note-storage";
import {
  getReferencesForUserLibraryEntry,
  getReferencedContentForUserLibraryEntry,
  getAnnotationRelationshipsForContentIds,
} from "./annotation-relationship-storage";
import {
  getChatThreadsForContentId,
  getAIChatContextReferencesForEntityIds,
} from "./chat-thread-storage";
import {
  loadSearchResultNotePresence,
  loadDirectSearchAnnotationReferences,
  loadDirectSearchResultNoteReferences,
} from "./search-annotation-storage";
import {
  loadSearchRelatedAnnotationsForResults,
  loadSearchAnnotationRelatedEntities,
  loadSearchExtraEntities,
} from "./search-related-annotation-storage";
import type { OperationArgs } from "./types";
import {
  getScopedNamedEntityIds,
  getNamedEntityQueryCandidates,
} from "./content-search-storage";
import {
  lexicalSearch,
  hybridSearch,
  hybridSearchWithScores,
} from "./content-search-storage";
import {
  setAnnotationPrivate,
  updateAnnotationEntity,
  createReferenceBetweenUserLibraryEntries,
  createReferenceBetweenUserLibraryEntriesByContentId,
} from "./annotation-write-storage";
import { saveAnnotationWithRelationships } from "./annotation-save-storage";

export type { SearchRetrievalExecutor } from "../types";

export interface DeletePageForUserResult {
  pageContentId?: string;
  deletedAnnotationContentIds: string[];
  deletedSelectorContentIds: string[];
  deletedPageContentIds: string[];
}

interface UserLibraryReferenceRow {
  source_library_id: string;
  target_library_id: string;
}

export class PageInteractionsStorage {
  constructor(
    private readonly deps: CommonStorageModuleDeps,
    private readonly searchRetrievalExecutor?: SearchRetrievalExecutor,
  ) {}

  private withDb<Args extends unknown[], Result>(
    operation: (db: CommonDataClient, ...args: Args) => Result,
  ): (...args: Args) => Result {
    return (...args) => operation(this.deps.storage, ...args);
  }

  private withSearchRetrieval<Args extends unknown[], Result>(
    operation: (
      deps: {
        db: CommonDataClient;
        searchRetrievalExecutor?: SearchRetrievalExecutor;
      },
      ...args: Args
    ) => Result,
  ): (...args: Args) => Result {
    return (...args) =>
      operation(
        {
          db: this.deps.storage,
          searchRetrievalExecutor: this.searchRetrievalExecutor,
        },
        ...args,
      );
  }

  getAgentSourceContentBlocks(
    ...args: OperationArgs<typeof getAgentSourceContentBlocks>
  ) {
    return getAgentSourceContentBlocks(this.deps.storage, ...args);
  }

  // Workflow entrypoints are attached by the PageInteractionsLogic composition.
  // Storage itself only owns the persistence methods below.
  declare saveUserLibraryEntry: (params: {
    userId: string;
    contentEntityId: string;
    userLibraryId?: string;
    now?: number;
    chargeMicros?: number;
  }) => Promise<{ libraryId: string; isNew: boolean }>;
  declare saveUserLibraryReference: (params: {
    userId: string;
    sourceLibraryId: string;
    targetLibraryId: string;
    relationshipType?: "reference" | "reply" | "chunks" | "selector" | null;
    replaceExistingTargets?: boolean;
  }) => Promise<void>;
  declare upsertContentEntityRelationship: (params: {
    sourceContentId: string;
    targetContentId: string;
    relationshipType?: "reference" | "reply" | "chunks" | "selector" | null;
    replaceExistingTargets?: boolean;
  }) => Promise<void>;
  declare saveSelector: (params: {
    userId: string;
    selector: SelectorEntity;
  }) => Promise<void>;
  declare updateSelector: (params: {
    userId: string;
    selector: SelectorEntity;
  }) => Promise<void>;
  declare deleteAnnotationsForPage: (
    pageId: string,
    options: { user_id: string },
  ) => Promise<{ ids: string[] }>;
  declare deletePageForUser: (
    pageId: string,
    options: { user_id: string },
  ) => Promise<DeletePageForUserResult>;
  declare deletePageEntityById: (
    pageId: string,
    options: { user_id: string },
  ) => Promise<void>;
  declare deleteAnnotationByContentId: (
    annotationId: string,
    options: { user_id: string },
  ) => Promise<void>;
  declare deleteSelectorByContentId: (
    selectorId: string,
    options: { user_id: string },
  ) => Promise<void>;
  declare saveContentEntity: (params: {
    data: ContentEntity;
    userId?: string;
    now?: number;
  }) => Promise<{ contentEntityId: string; isNew: boolean }>;
  declare addContentEntity: (params: {
    data: ContentEntity;
    userId?: string;
    now?: number;
  }) => Promise<{ contentEntityId: string; isNew: boolean }>;
  declare patchContentEntityMetadata: (params: {
    contentEntityId: string;
    patch: Record<string, unknown>;
  }) => Promise<void>;

  findOrdinaryTagByName = this.withDb(findOrdinaryTagByName);

  findOrdinaryTagsByNames = this.withDb(findOrdinaryTagsByNames);

  getUserId = getUserId;

  getCanonicalTagsForContentIds(
    ...args: OperationArgs<typeof getCanonicalTagsForContentIds>
  ) {
    return getCanonicalTagsForContentIds(this.deps.storage, ...args);
  }

  getPageTagsByLibraryId = this.withDb(getPageTagsByLibraryId);

  getUserLibraryEntryIdForContentId = this.withDb(
    getUserLibraryEntryIdForContentId,
  );

  getUserContentIdForLibraryEntryId = this.withDb(
    getUserContentIdForLibraryEntryId,
  );

  upsertContentEntityRelationshipRow = this.withDb(
    upsertContentEntityRelationshipRow,
  );

  resolveContentEntityIdForUser(
    ...args: OperationArgs<typeof resolveContentEntityIdForUser>
  ) {
    return resolveContentEntityIdForUser(this.deps.storage, ...args);
  }

  createContentEntity(...args: OperationArgs<typeof createContentEntity>) {
    return createContentEntity(this.deps.storage, ...args);
  }

  getContentEntityOwnershipForSave(
    ...args: OperationArgs<typeof getContentEntityOwnershipForSave>
  ) {
    return getContentEntityOwnershipForSave(this.deps.storage, ...args);
  }

  lookupContentEntityIdForSave(
    ...args: OperationArgs<typeof lookupContentEntityIdForSave>
  ) {
    return lookupContentEntityIdForSave(this.deps.storage, ...args);
  }

  updateContentEntityMetadataRecord(
    ...args: OperationArgs<typeof updateContentEntityMetadataRecord>
  ) {
    return updateContentEntityMetadataRecord(this.deps.storage, ...args);
  }

  createUserLibraryEntry(
    ...args: OperationArgs<typeof createUserLibraryEntry>
  ) {
    return createUserLibraryEntry(this.deps.storage, ...args);
  }

  upsertSelectorRecord(...args: OperationArgs<typeof upsertSelectorRecord>) {
    return upsertSelectorRecord(this.deps.storage, ...args);
  }

  updateSelectorRecord(...args: OperationArgs<typeof updateSelectorRecord>) {
    return updateSelectorRecord(this.deps.storage, ...args);
  }

  setUserSelectorColor(...args: OperationArgs<typeof setUserSelectorColor>) {
    return setUserSelectorColor(this.deps.storage, ...args);
  }

  deleteSelectorOutgoingRelationships(
    ...args: OperationArgs<typeof deleteSelectorOutgoingRelationships>
  ) {
    return deleteSelectorOutgoingRelationships(this.deps.storage, ...args);
  }

  writeSelectorTargetRelationship(
    ...args: OperationArgs<typeof writeSelectorTargetRelationship>
  ) {
    return writeSelectorTargetRelationship(this.deps.storage, ...args);
  }

  updateContentEntity = this.withDb(updateContentEntity);

  getContentEntityMetadataForPatch(
    ...args: OperationArgs<typeof getContentEntityMetadataForPatch>
  ) {
    return getContentEntityMetadataForPatch(this.deps.storage, ...args);
  }

  updateContentEntityMetadataPatch(
    ...args: OperationArgs<typeof updateContentEntityMetadataPatch>
  ) {
    return updateContentEntityMetadataPatch(this.deps.storage, ...args);
  }

  patchContentEntityMediaEntry(
    ...args: OperationArgs<typeof patchContentEntityMediaEntry>
  ) {
    return patchContentEntityMediaEntry(this.deps.storage, ...args);
  }

  setContentEntityMetadataStatus = this.withDb(setContentEntityMetadataStatus);

  selectorToMetadata(...args: Parameters<typeof selectorToMetadata>) {
    return selectorToMetadata(...args);
  }

  getGlobalSelectorsForExternalId(
    ...args: OperationArgs<typeof getGlobalSelectorsForExternalId>
  ) {
    return getGlobalSelectorsForExternalId(this.deps.storage, ...args);
  }

  getSelectorsByEntityIds(
    ...args: OperationArgs<typeof getSelectorsByEntityIds>
  ) {
    return getSelectorsByEntityIds(this.deps.storage, ...args);
  }

  getAIChatContextReferencesForEntityIds(
    ...args: OperationArgs<typeof getAIChatContextReferencesForEntityIds>
  ) {
    return getAIChatContextReferencesForEntityIds(this.deps.storage, ...args);
  }

  findLibraryEntryId = this.withDb(findLibraryEntryId);

  findContentEntityId = this.withDb(findContentEntityId);

  lookupUserLibraryRowByAnyId(
    ...args: OperationArgs<typeof lookupUserLibraryRowByAnyId>
  ) {
    return lookupUserLibraryRowByAnyId(this.deps.storage, ...args);
  }

  getUserOwnedAnnotationIdsForPage(
    ...args: OperationArgs<typeof getUserOwnedAnnotationIdsForPage>
  ) {
    return getUserOwnedAnnotationIdsForPage(this.deps.storage, ...args);
  }

  getUserOwnedSelectorIdsForDeletedAnnotations(
    ...args: OperationArgs<typeof getUserOwnedSelectorIdsForDeletedAnnotations>
  ) {
    return getUserOwnedSelectorIdsForDeletedAnnotations(
      this.deps.storage,
      ...args,
    );
  }

  deleteUserLibraryLinksForContentIds(
    ...args: OperationArgs<typeof deleteUserLibraryLinksForContentIds>
  ) {
    return deleteUserLibraryLinksForContentIds(this.deps.storage, ...args);
  }

  deleteRelationshipsForContentIds(
    ...args: OperationArgs<typeof deleteRelationshipsForContentIds>
  ) {
    return deleteRelationshipsForContentIds(this.deps.storage, ...args);
  }

  deleteRelationshipsBySourceId(
    ...args: OperationArgs<typeof deleteRelationshipsBySourceId>
  ) {
    return deleteRelationshipsBySourceId(this.deps.storage, ...args);
  }

  deleteRelationshipsByTargetId(
    ...args: OperationArgs<typeof deleteRelationshipsByTargetId>
  ) {
    return deleteRelationshipsByTargetId(this.deps.storage, ...args);
  }

  deleteUserOwnedContentEntityRows(
    ...args: OperationArgs<typeof deleteUserOwnedContentEntityRows>
  ) {
    return deleteUserOwnedContentEntityRows(this.deps.storage, ...args);
  }

  deletePageContentAndLibraryLink(
    ...args: OperationArgs<typeof deletePageContentAndLibraryLink>
  ) {
    return deletePageContentAndLibraryLink(this.deps.storage, ...args);
  }

  getUserOwnedSelectorIdsReferencedByAnnotation(
    ...args: OperationArgs<typeof getUserOwnedSelectorIdsReferencedByAnnotation>
  ) {
    return getUserOwnedSelectorIdsReferencedByAnnotation(
      this.deps.storage,
      ...args,
    );
  }

  getSelectorIdsWithNoNonAnchorReferences(
    ...args: OperationArgs<typeof getSelectorIdsWithNoNonAnchorReferences>
  ) {
    return getSelectorIdsWithNoNonAnchorReferences(this.deps.storage, ...args);
  }

  findPageEntityByNormalizedUrl = this.withDb(findPageEntityByNormalizedUrl);

  findPageEntityByExternalId = this.withDb(findPageEntityByExternalId);

  findPdfContentEntityIdByFingerprint = this.withDb(
    findPdfContentEntityIdByFingerprint,
  );

  listContentEntitiesForChunkBackfill = this.withDb(
    listContentEntitiesForChunkBackfill,
  );

  getSearchChunkContexts = this.withDb(getSearchChunkContexts);

  getSearchChunkMatchContexts = this.withDb(getSearchChunkMatchContexts);

  getPreferredSummaryChunkContext = this.withDb(
    getPreferredSummaryChunkContext,
  );

  savePdfDocumentData = this.withDb(savePdfDocumentData);

  getPdfDocumentData = this.withDb(getPdfDocumentData);

  getPdfSearchSnippets = this.withDb(getPdfSearchSnippets);

  getPersonalPageStatus(params: {
    userId: string;
    externalId: string;
    normalizedUrl: string;
  }): Effect.Effect<{ page: ContentEntity; noteCount: number } | null> {
    return getPersonalPageStatusEffect(this.deps.storage, params, (value) =>
      asContentEntity(value, { includeFullText: false }),
    );
  }

  findContentInUserLibraryByExternalId = this.withDb(
    findContentInUserLibraryByExternalId,
  );

  createTagEntity = this.withDb(createTagEntity);

  upsertExternalTagEntity = this.withDb(upsertExternalTagEntity);

  deleteTagEntity = this.withDb(deleteTagEntity);

  updateTagEntity = this.withDb(updateTagEntity);

  getAutoTaggingRules = this.withDb(getAutoTaggingRules);

  getAutoTaggingRulesForTagIds = this.withDb(getAutoTaggingRulesForTagIds);

  createAutoTaggingRuleEntity = this.withDb(createAutoTaggingRuleEntity);

  updateAutoTaggingRuleEntity = this.withDb(updateAutoTaggingRuleEntity);

  deleteAutoTaggingRuleEntity = this.withDb(deleteAutoTaggingRuleEntity);

  getSpecialTagByType = this.withDb(getSpecialTagByType);

  getOrCreateSpecialTagByType = this.withDb(getOrCreateSpecialTagByType);

  getSpecialTagTypeMapByIds = this.withDb(getSpecialTagTypeMapByIds);

  addTagRelationship = this.withDb(addTagRelationship);

  addTagToContentEntity = this.withDb(addTagToContentEntity);

  addTagToLibraryEntry = this.withDb(addTagToLibraryEntry);

  removeTagFromContentEntity = this.withDb(removeTagFromContentEntity);

  removeTagFromLibraryEntry = this.withDb(removeTagFromLibraryEntry);

  deleteTagRelationship = this.withDb(deleteTagRelationship);

  createReferenceBetweenUserLibraryEntries = this.withDb(
    createReferenceBetweenUserLibraryEntries,
  );

  createReferenceBetweenUserLibraryEntriesByContentId = this.withDb(
    createReferenceBetweenUserLibraryEntriesByContentId,
  );

  saveAnnotationWithRelationships = this.withDb(
    saveAnnotationWithRelationships,
  );

  setAnnotationPrivate = this.withDb(setAnnotationPrivate);

  updateAnnotationEntity = this.withDb(updateAnnotationEntity);

  getPageInfo = this.withDb(getPageInfo);

  listFailedUrlInboxEntries = this.withDb(listFailedUrlInboxEntries);

  upsertFailedUrlInboxEntry = upsertFailedUrlInboxEntry;

  deleteFailedUrlInboxEntry = this.withDb(deleteFailedUrlInboxEntry);

  deleteFailedUrlInboxEntryByNormalizedUrl = this.withDb(
    deleteFailedUrlInboxEntryByNormalizedUrl,
  );

  getSaveContentBulkImportProgress = this.withDb(
    getSaveContentBulkImportProgress,
  );

  getActiveContentProcessingRequestIdForContentEntity = this.withDb(
    getActiveContentProcessingRequestIdForContentEntity,
  );

  getContentProcessingAiConnectionUnavailable = this.withDb(
    getContentProcessingAiConnectionUnavailable,
  );

  getContentProcessingWaitStatus = this.withDb(getContentProcessingWaitStatus);

  getContentProcessingTranscriptionProgress = this.withDb(
    getContentProcessingTranscriptionProgress,
  );

  getFailedUrlInboxEntrySavePayload = this.withDb(
    getFailedUrlInboxEntrySavePayload,
  );

  getCurrentUserPageAnnotations = this.withDb(getCurrentUserPageAnnotations);

  getPageAnnotationsForServiceUser = this.withDb(
    getPageAnnotationsForServiceUser,
  );

  getSocialPageAnnotations = this.withDb(getSocialPageAnnotations);

  getAnnotationRelationshipContext = this.withDb(
    getAnnotationRelationshipContext,
  );

  getReferencesForUserLibraryEntry = this.withDb(
    getReferencesForUserLibraryEntry,
  );

  getReferencedContentForUserLibraryEntry = this.withDb(
    getReferencedContentForUserLibraryEntry,
  );

  getAnnotationRelationshipsForContentIds = this.withDb(
    getAnnotationRelationshipsForContentIds,
  );

  getNotesWithReferencesForLibraryEntry = this.withDb(
    getNotesWithReferencesForLibraryEntry,
  );

  getAnnotationRepliesForLibraryEntry = this.withDb(
    getAnnotationRepliesForLibraryEntry,
  );

  getChatThreadsForContentId = this.withDb(getChatThreadsForContentId);

  getContentEntityByExternalId = this.withDb(getContentEntityByExternalId);

  getContentEntityByUserLibraryId = this.withDb(
    getContentEntityByUserLibraryId,
  );

  getYoutubeTranscriptByExternalId = this.withDb(
    getYoutubeTranscriptByExternalId,
  );

  getContentEntitiesByIds = this.withDb(getContentEntitiesByIds);

  getDirectContentEntitiesByIds = this.withDb(getDirectContentEntitiesByIds);

  getNonPrivateContentEntitiesByIds = this.withDb(
    getNonPrivateContentEntitiesByIds,
  );

  getContentEntities = this.withDb(getContentEntities);

  getTagEntities = this.withDb(getTagEntities);

  getTagIdsByName = this.withDb(getTagIdsByName);

  getAllTagsSortedByLastUsed = this.withDb(getAllTagsSortedByLastUsed);

  getAllTagEntities = this.withDb(getAllTagEntities);

  getNamedEntityFilterOptions = this.withDb(getNamedEntityFilterOptions);

  getWebDomainFilterOptions = this.withDb(getWebDomainFilterOptions);

  getContentIdsForNamedEntityFilter = this.withDb(
    getContentIdsForNamedEntityFilter,
  );

  getNamedEntityAssociationsForContent = this.withDb(
    getNamedEntityAssociationsForContent,
  );

  submitNamedEntityFeedback = this.withDb(submitNamedEntityFeedback);

  resolveNamedEntityScopedContentEntityIds = this.withDb(
    resolveNamedEntityScopedContentEntityIds,
  );

  getLatestContentEntities(
    ...args: OperationArgs<typeof getLatestContentEntities>
  ) {
    return getLatestContentEntities(this.deps.storage, ...args);
  }

  generateContentId = async (options?: {
    user_id?: string;
  }): Promise<string> => {
    return generateUUID();
  };

  generateTagId = async (options?: { user_id?: string }): Promise<string> => {
    return generateUUID();
  };

  loadSearchResultNotePresence = this.withDb(loadSearchResultNotePresence);

  loadDirectSearchAnnotationReferences = this.withDb(
    loadDirectSearchAnnotationReferences,
  );

  loadDirectSearchResultNoteReferences = this.withDb(
    loadDirectSearchResultNoteReferences,
  );

  loadSearchRelatedAnnotationsForResults = (
    ...args: OperationArgs<typeof loadSearchRelatedAnnotationsForResults>
  ) =>
    loadSearchRelatedAnnotationsForResults(
      {
        db: this.deps.storage,
        getCurrentUserPageAnnotations: this.getCurrentUserPageAnnotations,
        getSocialPageAnnotations: this.getSocialPageAnnotations,
      },
      ...args,
    );

  loadSearchAnnotationRelatedEntities = this.withDb(
    loadSearchAnnotationRelatedEntities,
  );

  loadSearchExtraEntities = this.withDb(loadSearchExtraEntities);

  lexicalSearch = this.withSearchRetrieval(lexicalSearch);

  getScopedNamedEntityIds = this.withDb(getScopedNamedEntityIds);

  getNamedEntityQueryCandidates = this.withDb(getNamedEntityQueryCandidates);

  hybridSearch = this.withSearchRetrieval(hybridSearch);

  hybridSearchWithScores = this.withSearchRetrieval(hybridSearchWithScores);
}
