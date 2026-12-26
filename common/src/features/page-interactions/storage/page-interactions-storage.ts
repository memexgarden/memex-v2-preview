import type { SearchRetrievalExecutor } from "../types";
import type { CommonStorageModuleDeps } from "@app/common/features/core/database/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { getUserId } from "../utils/get-user-id";
import * as libraryEntries from "./library-entry-lookup-storage";
import * as namedEntities from "./named-entity-storage";
import * as entityQueries from "./content-entity-query-storage";
import * as tags from "./tag-storage";
import * as tagQueries from "./tag-query-storage";
import * as tagLinks from "./tag-relationship-storage";
import * as autoTagging from "./auto-tagging-rule-storage";
import * as externalIds from "./external-id-lookup-storage";
import * as listing from "./content-entity-listing-storage";
import * as entityWrites from "./content-entity-write-storage";
import * as selectors from "./selector-storage";
import * as deletion from "./content-deletion-storage";
import * as chunkContexts from "./search-chunk-context-storage";
import * as agentSources from "./agent-source-storage";
import * as pdfDocuments from "./pdf-document-storage";
import * as failedUrls from "./failed-url-inbox-storage";
import * as processing from "./content-processing-status-storage";
import * as pageAnnotations from "./page-annotation-storage";
import * as libraryNotes from "./library-note-storage";
import * as annotationLinks from "./annotation-relationship-storage";
import * as chatThreads from "./chat-thread-storage";
import * as searchAnnotations from "./search-annotation-storage";
import * as relatedAnnotations from "./search-related-annotation-storage";
import type { OperationArgs as Args, WorkflowEntrypoints } from "./types";
import * as contentSearch from "./content-search-storage";
import * as annotationWrites from "./annotation-write-storage";
import * as annotationSave from "./annotation-save-storage";
import { generateContentId, generateTagId } from "../utils/generate-entity-id";

export type { SearchRetrievalExecutor } from "../types";

export interface DeletePageForUserResult {
  pageContentId?: string;
  deletedAnnotationContentIds: string[];
  deletedSelectorContentIds: string[];
  deletedPageContentIds: string[];
}

type PageInteractionsStorageDeps = CommonStorageModuleDeps & {
  searchRetrievalExecutor?: SearchRetrievalExecutor;
  /** The backend moves page bodies out of the metadata before each write. */
  metadataWrites?: entityWrites.ContentEntityMetadataWrites;
};

export class PageInteractionsStorage {
  constructor(private readonly deps: PageInteractionsStorageDeps) {}

  private get client() {
    return this.deps.storage;
  }

  private get writes() {
    return this.deps.metadataWrites ?? entityWrites;
  }

  private withDb<Rest extends unknown[], Result>(
    operation: (db: CommonDataClient, ...args: Rest) => Result,
  ): (...args: Rest) => Result {
    return (...args) => operation(this.client, ...args);
  }

  private withSearchRetrieval<Rest extends unknown[], Result>(
    operation: (
      deps: contentSearch.SearchRetrievalDeps,
      ...args: Rest
    ) => Result,
  ): (...args: Rest) => Result {
    return (...args) =>
      operation(
        {
          db: this.client,
          searchRetrievalExecutor: this.deps.searchRetrievalExecutor,
        },
        ...args,
      );
  }

  getAgentSourceContentBlocks(
    ...args: Args<typeof agentSources.getAgentSourceContentBlocks>
  ) {
    return agentSources.getAgentSourceContentBlocks(this.client, ...args);
  }

  // Workflow entrypoints are attached by the PageInteractionsLogic composition.
  // Storage itself only owns the persistence methods below.
  declare saveUserLibraryEntry: WorkflowEntrypoints["saveUserLibraryEntry"];
  declare saveUserLibraryReference: WorkflowEntrypoints["saveUserLibraryReference"];
  declare upsertContentEntityRelationship: WorkflowEntrypoints["upsertContentEntityRelationship"];
  declare saveSelector: WorkflowEntrypoints["saveSelector"];
  declare updateSelector: WorkflowEntrypoints["updateSelector"];
  declare deleteAnnotationsForPage: WorkflowEntrypoints["deleteAnnotationsForPage"];
  declare deletePageForUser: (
    pageId: string,
    options: { user_id: string },
  ) => Promise<DeletePageForUserResult>;
  declare deletePageEntityById: WorkflowEntrypoints["deletePageEntityById"];
  declare deleteAnnotationByContentId: WorkflowEntrypoints["deleteAnnotationByContentId"];
  declare deleteSelectorByContentId: WorkflowEntrypoints["deleteSelectorByContentId"];
  declare saveContentEntity: WorkflowEntrypoints["saveContentEntity"];
  declare addContentEntity: WorkflowEntrypoints["addContentEntity"];
  declare patchContentEntityMetadata: WorkflowEntrypoints["patchContentEntityMetadata"];

  findOrdinaryTagByName = this.withDb(tags.findOrdinaryTagByName);
  findOrdinaryTagsByNames = this.withDb(tags.findOrdinaryTagsByNames);
  getUserId = getUserId;

  getCanonicalTagsForContentIds(
    ...args: Args<typeof entityQueries.getCanonicalTagsForContentIds>
  ) {
    return entityQueries.getCanonicalTagsForContentIds(this.client, ...args);
  }

  getPageTagsByLibraryId = this.withDb(tagQueries.getPageTagsByLibraryId);

  getUserLibraryEntryIdForContentId = this.withDb(
    libraryEntries.getUserLibraryEntryIdForContentId,
  );

  getUserContentIdForLibraryEntryId = this.withDb(
    libraryEntries.getUserContentIdForLibraryEntryId,
  );

  upsertContentEntityRelationshipRow = this.withDb(
    entityWrites.upsertContentEntityRelationshipRow,
  );

  resolveContentEntityIdForUser(
    ...args: Args<typeof libraryEntries.resolveContentEntityIdForUser>
  ) {
    return libraryEntries.resolveContentEntityIdForUser(this.client, ...args);
  }

  createContentEntity(...args: Args<typeof entityWrites.createContentEntity>) {
    return this.writes.createContentEntity(this.client, ...args);
  }

  getContentEntityOwnershipForSave(
    ...args: Args<typeof entityWrites.getContentEntityOwnershipForSave>
  ) {
    return entityWrites.getContentEntityOwnershipForSave(this.client, ...args);
  }

  lookupContentEntityIdForSave(
    ...args: Args<typeof entityWrites.lookupContentEntityIdForSave>
  ) {
    return entityWrites.lookupContentEntityIdForSave(this.client, ...args);
  }

  updateContentEntityMetadataRecord(
    ...args: Args<typeof entityWrites.updateContentEntityMetadataRecord>
  ) {
    return this.writes.updateContentEntityMetadataRecord(this.client, ...args);
  }

  createUserLibraryEntry(
    ...args: Args<typeof entityWrites.createUserLibraryEntry>
  ) {
    return entityWrites.createUserLibraryEntry(this.client, ...args);
  }

  upsertSelectorRecord(...args: Args<typeof selectors.upsertSelectorRecord>) {
    return selectors.upsertSelectorRecord(this.client, ...args);
  }

  updateSelectorRecord(...args: Args<typeof selectors.updateSelectorRecord>) {
    return selectors.updateSelectorRecord(this.client, ...args);
  }

  setUserSelectorColor(...args: Args<typeof selectors.setUserSelectorColor>) {
    return selectors.setUserSelectorColor(this.client, ...args);
  }

  deleteSelectorOutgoingRelationships(
    ...args: Args<typeof selectors.deleteSelectorOutgoingRelationships>
  ) {
    return selectors.deleteSelectorOutgoingRelationships(this.client, ...args);
  }

  writeSelectorTargetRelationship(
    ...args: Args<typeof selectors.writeSelectorTargetRelationship>
  ) {
    return selectors.writeSelectorTargetRelationship(this.client, ...args);
  }

  updateContentEntity = (
    ...args: Args<typeof entityWrites.updateContentEntity>
  ) => this.writes.updateContentEntity(this.client, ...args);

  getContentEntityMetadataForPatch(
    ...args: Args<typeof entityWrites.getContentEntityMetadataForPatch>
  ) {
    return entityWrites.getContentEntityMetadataForPatch(this.client, ...args);
  }

  updateContentEntityMetadataPatch(
    ...args: Args<typeof entityWrites.updateContentEntityMetadataPatch>
  ) {
    return this.writes.updateContentEntityMetadataPatch(this.client, ...args);
  }

  patchContentEntityMediaEntry(
    ...args: Args<typeof entityWrites.patchContentEntityMediaEntry>
  ) {
    return this.writes.patchContentEntityMediaEntry(this.client, ...args);
  }

  setContentEntityMetadataStatus = this.withDb(
    entityWrites.setContentEntityMetadataStatus,
  );

  selectorToMetadata(...args: Parameters<typeof selectors.selectorToMetadata>) {
    return selectors.selectorToMetadata(...args);
  }

  getGlobalSelectorsForExternalId(
    ...args: Args<typeof selectors.getGlobalSelectorsForExternalId>
  ) {
    return selectors.getGlobalSelectorsForExternalId(this.client, ...args);
  }

  getSelectorsByEntityIds(
    ...args: Args<typeof selectors.getSelectorsByEntityIds>
  ) {
    return selectors.getSelectorsByEntityIds(this.client, ...args);
  }

  getAIChatContextReferencesForEntityIds(
    ...args: Args<typeof chatThreads.getAIChatContextReferencesForEntityIds>
  ) {
    return chatThreads.getAIChatContextReferencesForEntityIds(
      this.client,
      ...args,
    );
  }

  findLibraryEntryId = this.withDb(libraryEntries.findLibraryEntryId);
  findContentEntityId = this.withDb(libraryEntries.findContentEntityId);

  lookupUserLibraryRowByAnyId(
    ...args: Args<typeof libraryEntries.lookupUserLibraryRowByAnyId>
  ) {
    return libraryEntries.lookupUserLibraryRowByAnyId(this.client, ...args);
  }

  getUserOwnedAnnotationIdsForPage(
    ...args: Args<typeof deletion.getUserOwnedAnnotationIdsForPage>
  ) {
    return deletion.getUserOwnedAnnotationIdsForPage(this.client, ...args);
  }

  getUserOwnedSelectorIdsForDeletedAnnotations(
    ...args: Args<typeof deletion.getUserOwnedSelectorIdsForDeletedAnnotations>
  ) {
    return deletion.getUserOwnedSelectorIdsForDeletedAnnotations(
      this.client,
      ...args,
    );
  }

  deleteUserLibraryLinksForContentIds(
    ...args: Args<typeof deletion.deleteUserLibraryLinksForContentIds>
  ) {
    return deletion.deleteUserLibraryLinksForContentIds(this.client, ...args);
  }

  deleteRelationshipsForContentIds(
    ...args: Args<typeof deletion.deleteRelationshipsForContentIds>
  ) {
    return deletion.deleteRelationshipsForContentIds(this.client, ...args);
  }

  deleteRelationshipsBySourceId(
    ...args: Args<typeof deletion.deleteRelationshipsBySourceId>
  ) {
    return deletion.deleteRelationshipsBySourceId(this.client, ...args);
  }

  deleteRelationshipsByTargetId(
    ...args: Args<typeof deletion.deleteRelationshipsByTargetId>
  ) {
    return deletion.deleteRelationshipsByTargetId(this.client, ...args);
  }

  deleteUserOwnedContentEntityRows(
    ...args: Args<typeof deletion.deleteUserOwnedContentEntityRows>
  ) {
    return deletion.deleteUserOwnedContentEntityRows(this.client, ...args);
  }

  deletePageContentAndLibraryLink(
    ...args: Args<typeof deletion.deletePageContentAndLibraryLink>
  ) {
    return deletion.deletePageContentAndLibraryLink(this.client, ...args);
  }

  getUserOwnedSelectorIdsReferencedByAnnotation(
    ...args: Args<typeof deletion.getUserOwnedSelectorIdsReferencedByAnnotation>
  ) {
    return deletion.getUserOwnedSelectorIdsReferencedByAnnotation(
      this.client,
      ...args,
    );
  }

  getSelectorIdsWithNoNonAnchorReferences(
    ...args: Args<typeof deletion.getSelectorIdsWithNoNonAnchorReferences>
  ) {
    return deletion.getSelectorIdsWithNoNonAnchorReferences(
      this.client,
      ...args,
    );
  }

  findPageEntityByNormalizedUrl = this.withDb(
    externalIds.findPageEntityByNormalizedUrl,
  );

  findPageEntityByExternalId = this.withDb(
    externalIds.findPageEntityByExternalId,
  );

  findPdfContentEntityIdByFingerprint = this.withDb(
    externalIds.findPdfContentEntityIdByFingerprint,
  );

  listContentEntitiesForChunkBackfill = this.withDb(
    listing.listContentEntitiesForChunkBackfill,
  );

  getSearchChunkContexts = this.withDb(chunkContexts.getSearchChunkContexts);

  getSearchChunkMatchContexts = this.withDb(
    chunkContexts.getSearchChunkMatchContexts,
  );

  getPreferredSummaryChunkContext = this.withDb(
    chunkContexts.getPreferredSummaryChunkContext,
  );

  savePdfDocumentData = this.withDb(pdfDocuments.savePdfDocumentData);
  getPdfDocumentData = this.withDb(pdfDocuments.getPdfDocumentData);
  getPdfSearchSnippets = this.withDb(pdfDocuments.getPdfSearchSnippets);

  getPersonalPageStatus(
    ...args: Args<typeof externalIds.getPersonalPageStatus>
  ) {
    return externalIds.getPersonalPageStatus(this.client, ...args);
  }

  findContentInUserLibraryByExternalId = this.withDb(
    externalIds.findContentInUserLibraryByExternalId,
  );

  createTagEntity = this.withDb(tags.createTagEntity);
  upsertExternalTagEntity = this.withDb(tags.upsertExternalTagEntity);
  deleteTagEntity = this.withDb(tags.deleteTagEntity);
  updateTagEntity = this.withDb(tags.updateTagEntity);
  listTagRules = this.withDb(autoTagging.listRules);
  getAutoTaggingRules = this.withDb(autoTagging.getAutoTaggingRules);

  getAutoTaggingRulesForTagIds = this.withDb(
    autoTagging.getAutoTaggingRulesForTagIds,
  );

  createAutoTaggingRuleEntity = this.withDb(
    autoTagging.createAutoTaggingRuleEntity,
  );

  updateAutoTaggingRuleEntity = this.withDb(
    autoTagging.updateAutoTaggingRuleEntity,
  );

  deleteAutoTaggingRuleEntity = this.withDb(
    autoTagging.deleteAutoTaggingRuleEntity,
  );

  getSpecialTagByType = this.withDb(tagQueries.getSpecialTagByType);

  getOrCreateSpecialTagByType = this.withDb(
    tagQueries.getOrCreateSpecialTagByType,
  );

  getSpecialTagTypeMapByIds = this.withDb(tagQueries.getSpecialTagTypeMapByIds);
  addTagRelationship = this.withDb(tagLinks.addTagRelationship);
  addTagToContentEntity = this.withDb(tagLinks.addTagToContentEntity);
  addTagToLibraryEntry = this.withDb(tagLinks.addTagToLibraryEntry);
  removeTagFromContentEntity = this.withDb(tagLinks.removeTagFromContentEntity);
  removeTagFromLibraryEntry = this.withDb(tagLinks.removeTagFromLibraryEntry);
  deleteTagRelationship = this.withDb(tagLinks.deleteTagRelationship);

  createReferenceBetweenUserLibraryEntries = this.withDb(
    annotationWrites.createReferenceBetweenUserLibraryEntries,
  );

  createReferenceBetweenUserLibraryEntriesByContentId = this.withDb(
    annotationWrites.createReferenceBetweenUserLibraryEntriesByContentId,
  );

  saveAnnotationWithRelationships = this.withDb(
    annotationSave.saveAnnotationWithRelationships,
  );

  setAnnotationPrivate = this.withDb(annotationWrites.setAnnotationPrivate);
  updateAnnotationEntity = this.withDb(annotationWrites.updateAnnotationEntity);
  getPageInfo = this.withDb(externalIds.getPageInfo);
  listFailedUrlInboxEntries = this.withDb(failedUrls.listFailedUrlInboxEntries);
  upsertFailedUrlInboxEntry = failedUrls.upsertFailedUrlInboxEntry;
  deleteFailedUrlInboxEntry = this.withDb(failedUrls.deleteFailedUrlInboxEntry);

  deleteFailedUrlInboxEntryByNormalizedUrl = this.withDb(
    failedUrls.deleteFailedUrlInboxEntryByNormalizedUrl,
  );

  getSaveContentBulkImportProgress = this.withDb(
    processing.getSaveContentBulkImportProgress,
  );

  getActiveContentProcessingRequestIdForContentEntity = this.withDb(
    processing.getActiveContentProcessingRequestIdForContentEntity,
  );

  getContentProcessingAiConnectionUnavailable = this.withDb(
    processing.getContentProcessingAiConnectionUnavailable,
  );

  getContentProcessingWaitStatus = this.withDb(
    processing.getContentProcessingWaitStatus,
  );

  getContentProcessingTranscriptionProgress = this.withDb(
    processing.getContentProcessingTranscriptionProgress,
  );

  getFailedUrlInboxEntrySavePayload = this.withDb(
    failedUrls.getFailedUrlInboxEntrySavePayload,
  );

  getCurrentUserPageAnnotations = this.withDb(
    pageAnnotations.getCurrentUserPageAnnotations,
  );

  getPageAnnotationsForServiceUser = this.withDb(
    pageAnnotations.getPageAnnotationsForServiceUser,
  );

  getSocialPageAnnotations = this.withDb(
    pageAnnotations.getSocialPageAnnotations,
  );

  getAnnotationRelationshipContext = this.withDb(
    pageAnnotations.getAnnotationRelationshipContext,
  );

  getReferencesForUserLibraryEntry = this.withDb(
    annotationLinks.getReferencesForUserLibraryEntry,
  );

  getReferencedContentForUserLibraryEntry = this.withDb(
    annotationLinks.getReferencedContentForUserLibraryEntry,
  );

  getAnnotationRelationshipsForContentIds = this.withDb(
    annotationLinks.getAnnotationRelationshipsForContentIds,
  );

  getNotesWithReferencesForLibraryEntry = this.withDb(
    libraryNotes.getNotesWithReferencesForLibraryEntry,
  );

  getAnnotationRepliesForLibraryEntry = this.withDb(
    libraryNotes.getAnnotationRepliesForLibraryEntry,
  );

  getChatThreadsForContentId = this.withDb(
    chatThreads.getChatThreadsForContentId,
  );

  getContentEntityByExternalId = this.withDb(
    listing.getContentEntityByExternalId,
  );

  getContentEntityByUserLibraryId = this.withDb(
    listing.getContentEntityByUserLibraryId,
  );

  getYoutubeTranscriptByExternalId = this.withDb(
    listing.getYoutubeTranscriptByExternalId,
  );

  getContentEntitiesByIds = this.withDb(entityQueries.getContentEntitiesByIds);

  getDirectContentEntitiesByIds = this.withDb(
    entityQueries.getDirectContentEntitiesByIds,
  );

  getNonPrivateContentEntitiesByIds = this.withDb(
    entityQueries.getNonPrivateContentEntitiesByIds,
  );

  getContentEntities = this.withDb(listing.getContentEntities);
  getTagEntities = this.withDb(tagQueries.getTagEntities);
  getTagIdsByName = this.withDb(tagQueries.getTagIdsByName);

  getAllTagsSortedByLastUsed = this.withDb(
    tagQueries.getAllTagsSortedByLastUsed,
  );

  getAllTagEntities = this.withDb(tagQueries.getAllTagEntities);

  getNamedEntityFilterOptions = this.withDb(
    namedEntities.getNamedEntityFilterOptions,
  );

  getWebDomainFilterOptions = this.withDb(
    namedEntities.getWebDomainFilterOptions,
  );

  getContentIdsForNamedEntityFilter = this.withDb(
    namedEntities.getContentIdsForNamedEntityFilter,
  );

  getNamedEntityAssociationsForContent = this.withDb(
    namedEntities.getNamedEntityAssociationsForContent,
  );

  submitNamedEntityFeedback = this.withDb(
    namedEntities.submitNamedEntityFeedback,
  );

  resolveNamedEntityScopedContentEntityIds = this.withDb(
    namedEntities.resolveNamedEntityScopedContentEntityIds,
  );

  getLatestContentEntities(
    ...args: Args<typeof listing.getLatestContentEntities>
  ) {
    return listing.getLatestContentEntities(this.client, ...args);
  }

  generateContentId = generateContentId;
  generateTagId = generateTagId;

  loadSearchResultNotePresence = this.withDb(
    searchAnnotations.loadSearchResultNotePresence,
  );

  loadDirectSearchAnnotationReferences = this.withDb(
    searchAnnotations.loadDirectSearchAnnotationReferences,
  );

  loadDirectSearchResultNoteReferences = this.withDb(
    searchAnnotations.loadDirectSearchResultNoteReferences,
  );

  loadSearchRelatedAnnotationsForResults = (
    ...args: Args<
      typeof relatedAnnotations.loadSearchRelatedAnnotationsForResults
    >
  ) =>
    relatedAnnotations.loadSearchRelatedAnnotationsForResults(
      {
        db: this.client,
        getCurrentUserPageAnnotations: this.getCurrentUserPageAnnotations,
        getSocialPageAnnotations: this.getSocialPageAnnotations,
      },
      ...args,
    );

  loadSearchAnnotationRelatedEntities = this.withDb(
    relatedAnnotations.loadSearchAnnotationRelatedEntities,
  );

  loadSearchExtraEntities = this.withDb(
    relatedAnnotations.loadSearchExtraEntities,
  );

  lexicalSearch = this.withSearchRetrieval(contentSearch.lexicalSearch);
  getScopedNamedEntityIds = this.withDb(contentSearch.getScopedNamedEntityIds);

  getNamedEntityQueryCandidates = this.withDb(
    contentSearch.getNamedEntityQueryCandidates,
  );

  hybridSearch = this.withSearchRetrieval(contentSearch.hybridSearch);

  hybridSearchWithScores = this.withSearchRetrieval(
    contentSearch.hybridSearchWithScores,
  );
}
