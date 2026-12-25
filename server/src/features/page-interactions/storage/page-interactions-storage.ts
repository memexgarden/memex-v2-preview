import { Effect } from "effect";
import type {
  Database,
  Json,
} from "@app/common/features/core/database/database.types";
import { isRecord } from "@app/common/features/page-interactions/utils/is-record";
import { requireSearchChunkText } from "@app/common/features/core/utils/search/search-chunk-text";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "~/features/core/storage/backend-read-query";
import { attempt } from "../../core/utils/attempt";
import { readByIdsEffect } from "../../core/storage/read-by-ids";
import { writePostgrestEffect } from "../../core/utils/postgrest-write";
import {
  offloadContentBodies,
  type PageBodyStorage,
} from "../utils/offload-content-bodies";
import * as contentProcessingRequests from "./content-processing-request-storage";
import * as failureInbox from "./failure-inbox-storage";
import * as pdfIngestionJobs from "./pdf-ingestion-job-storage";
import * as storedEntities from "./stored-content-entity-storage";
import type { ContentEntityRow } from "../types";
import type {
  CommonPageLookups,
  CommonPageOperations,
  PageInteractionsStorageInterface,
  ContentEntityLookupRow,
  ContentEntityInsert,
  FailedUrlInboxInsert,
} from "./types";

/**
 * The page Storage of the backend. `common` supplies the operations that all
 * runtimes have; its metadata writes come from
 * `createContentEntityMetadataWrites`, so each metadata write of the server
 * moves page bodies to object storage first.
 */
export class PageInteractionsStorage implements PageInteractionsStorageInterface {
  constructor(
    private readonly deps: {
      db: BackendDatabaseClient;
      common: CommonPageOperations & CommonPageLookups;
      contentBodies: PageBodyStorage;
    },
  ) {}

  saveUserLibraryEntry: CommonPageOperations["saveUserLibraryEntry"] = (
    ...args
  ) => this.deps.common.saveUserLibraryEntry(...args);

  saveUserLibraryReference: CommonPageOperations["saveUserLibraryReference"] = (
    ...args
  ) => this.deps.common.saveUserLibraryReference(...args);

  upsertContentEntityRelationship: CommonPageOperations["upsertContentEntityRelationship"] =
    (...args) => this.deps.common.upsertContentEntityRelationship(...args);

  deletePageForUser: CommonPageOperations["deletePageForUser"] = (...args) =>
    this.deps.common.deletePageForUser(...args);

  deleteAnnotationByContentId: CommonPageOperations["deleteAnnotationByContentId"] =
    (...args) => this.deps.common.deleteAnnotationByContentId(...args);

  deleteSelectorByContentId: CommonPageOperations["deleteSelectorByContentId"] =
    (...args) => this.deps.common.deleteSelectorByContentId(...args);

  saveContentEntity: CommonPageOperations["saveContentEntity"] = (...args) =>
    this.deps.common.saveContentEntity(...args);

  lookupContentEntityIdForSave: PageInteractionsStorageInterface["lookupContentEntityIdForSave"] =
    (...args) =>
      attempt(() => this.deps.common.lookupContentEntityIdForSave(...args));

  patchContentEntityMetadata: CommonPageOperations["patchContentEntityMetadata"] =
    (...args) => this.deps.common.patchContentEntityMetadata(...args);

  findOrdinaryTagsByNames: CommonPageOperations["findOrdinaryTagsByNames"] = (
    ...args
  ) => this.deps.common.findOrdinaryTagsByNames(...args);

  getUserLibraryEntryIdForContentId: CommonPageOperations["getUserLibraryEntryIdForContentId"] =
    (...args) => this.deps.common.getUserLibraryEntryIdForContentId(...args);

  setUserSelectorColor: CommonPageOperations["setUserSelectorColor"] = (
    ...args
  ) => this.deps.common.setUserSelectorColor(...args);

  updateContentEntity: CommonPageOperations["updateContentEntity"] = (
    ...args
  ) => this.deps.common.updateContentEntity(...args);

  patchContentEntityMediaEntry: CommonPageOperations["patchContentEntityMediaEntry"] =
    (...args) => this.deps.common.patchContentEntityMediaEntry(...args);

  setContentEntityMetadataStatus: CommonPageOperations["setContentEntityMetadataStatus"] =
    (...args) => this.deps.common.setContentEntityMetadataStatus(...args);

  findLibraryEntryId: CommonPageOperations["findLibraryEntryId"] = (...args) =>
    this.deps.common.findLibraryEntryId(...args);

  lookupUserLibraryRowByAnyId: CommonPageOperations["lookupUserLibraryRowByAnyId"] =
    (...args) => this.deps.common.lookupUserLibraryRowByAnyId(...args);

  deleteUserLibraryLinksForContentIds: CommonPageOperations["deleteUserLibraryLinksForContentIds"] =
    (...args) => this.deps.common.deleteUserLibraryLinksForContentIds(...args);

  deleteRelationshipsForContentIds: CommonPageOperations["deleteRelationshipsForContentIds"] =
    (...args) => this.deps.common.deleteRelationshipsForContentIds(...args);

  deleteUserOwnedContentEntityRows: CommonPageOperations["deleteUserOwnedContentEntityRows"] =
    (...args) => this.deps.common.deleteUserOwnedContentEntityRows(...args);

  getUserOwnedSelectorIdsReferencedByAnnotation: CommonPageOperations["getUserOwnedSelectorIdsReferencedByAnnotation"] =
    (...args) =>
      this.deps.common.getUserOwnedSelectorIdsReferencedByAnnotation(...args);

  getSearchChunkMatchContexts: CommonPageOperations["getSearchChunkMatchContexts"] =
    (...args) => this.deps.common.getSearchChunkMatchContexts(...args);

  getPdfSearchSnippets: CommonPageOperations["getPdfSearchSnippets"] = (
    ...args
  ) => this.deps.common.getPdfSearchSnippets(...args);

  findContentInUserLibraryByExternalId: CommonPageOperations["findContentInUserLibraryByExternalId"] =
    (...args) => this.deps.common.findContentInUserLibraryByExternalId(...args);

  createTagEntity: CommonPageOperations["createTagEntity"] = (...args) =>
    this.deps.common.createTagEntity(...args);

  upsertExternalTagEntity: CommonPageOperations["upsertExternalTagEntity"] = (
    ...args
  ) => this.deps.common.upsertExternalTagEntity(...args);

  deleteTagEntity: CommonPageOperations["deleteTagEntity"] = (...args) =>
    this.deps.common.deleteTagEntity(...args);

  updateTagEntity: CommonPageOperations["updateTagEntity"] = (...args) =>
    this.deps.common.updateTagEntity(...args);

  getAutoTaggingRules: CommonPageOperations["getAutoTaggingRules"] = (
    ...args
  ) => this.deps.common.getAutoTaggingRules(...args);

  createAutoTaggingRuleEntity: CommonPageOperations["createAutoTaggingRuleEntity"] =
    (...args) => this.deps.common.createAutoTaggingRuleEntity(...args);

  getOrCreateSpecialTagByType: CommonPageOperations["getOrCreateSpecialTagByType"] =
    (...args) => this.deps.common.getOrCreateSpecialTagByType(...args);

  addTagRelationship: CommonPageOperations["addTagRelationship"] = (...args) =>
    this.deps.common.addTagRelationship(...args);

  addTagToContentEntity: CommonPageOperations["addTagToContentEntity"] = (
    ...args
  ) => this.deps.common.addTagToContentEntity(...args);

  removeTagFromContentEntity: CommonPageOperations["removeTagFromContentEntity"] =
    (...args) => this.deps.common.removeTagFromContentEntity(...args);

  saveAnnotationWithRelationships: CommonPageOperations["saveAnnotationWithRelationships"] =
    (...args) => this.deps.common.saveAnnotationWithRelationships(...args);

  setAnnotationPrivate: CommonPageOperations["setAnnotationPrivate"] = (
    ...args
  ) => this.deps.common.setAnnotationPrivate(...args);

  getPageAnnotationsForServiceUser: CommonPageOperations["getPageAnnotationsForServiceUser"] =
    (...args) => this.deps.common.getPageAnnotationsForServiceUser(...args);

  getReferencesForUserLibraryEntry: CommonPageOperations["getReferencesForUserLibraryEntry"] =
    (...args) => this.deps.common.getReferencesForUserLibraryEntry(...args);

  getReferencedContentForUserLibraryEntry: CommonPageOperations["getReferencedContentForUserLibraryEntry"] =
    (...args) =>
      this.deps.common.getReferencedContentForUserLibraryEntry(...args);

  getAnnotationRelationshipsForContentIds: CommonPageOperations["getAnnotationRelationshipsForContentIds"] =
    (...args) =>
      this.deps.common.getAnnotationRelationshipsForContentIds(...args);

  getContentEntityByExternalId: CommonPageOperations["getContentEntityByExternalId"] =
    (...args) => this.deps.common.getContentEntityByExternalId(...args);

  getContentEntityByUserLibraryId: CommonPageOperations["getContentEntityByUserLibraryId"] =
    (...args) => this.deps.common.getContentEntityByUserLibraryId(...args);

  getYoutubeTranscriptByExternalId: CommonPageOperations["getYoutubeTranscriptByExternalId"] =
    (...args) => this.deps.common.getYoutubeTranscriptByExternalId(...args);

  getContentEntitiesByIds: CommonPageOperations["getContentEntitiesByIds"] = (
    ...args
  ) => this.deps.common.getContentEntitiesByIds(...args);

  getDirectContentEntitiesByIds: CommonPageOperations["getDirectContentEntitiesByIds"] =
    (...args) => this.deps.common.getDirectContentEntitiesByIds(...args);

  getTagEntities: CommonPageOperations["getTagEntities"] = (...args) =>
    this.deps.common.getTagEntities(...args);

  getTagIdsByName: CommonPageOperations["getTagIdsByName"] = (...args) =>
    this.deps.common.getTagIdsByName(...args);

  getAllTagEntities: CommonPageOperations["getAllTagEntities"] = (...args) =>
    this.deps.common.getAllTagEntities(...args);

  resolveNamedEntityScopedContentEntityIds: CommonPageOperations["resolveNamedEntityScopedContentEntityIds"] =
    (...args) =>
      this.deps.common.resolveNamedEntityScopedContentEntityIds(...args);

  loadDirectSearchAnnotationReferences: CommonPageOperations["loadDirectSearchAnnotationReferences"] =
    (...args) => this.deps.common.loadDirectSearchAnnotationReferences(...args);

  loadDirectSearchResultNoteReferences: CommonPageOperations["loadDirectSearchResultNoteReferences"] =
    (...args) => this.deps.common.loadDirectSearchResultNoteReferences(...args);

  loadSearchExtraEntities: CommonPageOperations["loadSearchExtraEntities"] = (
    ...args
  ) => this.deps.common.loadSearchExtraEntities(...args);

  lexicalSearch: CommonPageOperations["lexicalSearch"] = (...args) =>
    this.deps.common.lexicalSearch(...args);

  getScopedNamedEntityIds: CommonPageOperations["getScopedNamedEntityIds"] = (
    ...args
  ) => this.deps.common.getScopedNamedEntityIds(...args);

  getNamedEntityQueryCandidates: CommonPageOperations["getNamedEntityQueryCandidates"] =
    (...args) => this.deps.common.getNamedEntityQueryCandidates(...args);

  hybridSearch: CommonPageOperations["hybridSearch"] = (...args) =>
    this.deps.common.hybridSearch(...args);

  async assignContentOwnerIfUnownedOrMatching(params: {
    contentEntityId: string;
    contentType: ContentEntityRow["type"];
    publicWebScope: string;
    userId: string;
  }): Promise<boolean> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .update({ user_id: params.userId })
      .eq("id", params.contentEntityId)
      .eq("type", params.contentType)
      .eq("metadata->>public_web_scope", params.publicWebScope)
      .or(`user_id.is.null,user_id.eq.${params.userId}`)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    return Boolean(data);
  }

  async getContentEntityLifecycleStatus(
    contentEntityId: string,
  ): Promise<string | null> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("lifecycle_status")
      .eq("id", contentEntityId)
      .maybeSingle();

    if (error) throw error;
    return data?.lifecycle_status ?? null;
  }

  async getContentEntityIdentity(
    contentEntityId: string,
  ): Promise<Pick<ContentEntityRow, "id" | "type"> | null> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("id, type")
      .eq("id", contentEntityId)
      .maybeSingle();

    if (error) throw error;
    return data;
  }

  async contentEntityExists(contentEntityId: string): Promise<boolean> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("id")
      .eq("id", contentEntityId)
      .maybeSingle();

    if (error) throw error;
    return Boolean(data?.id);
  }

  listContentEntityLookupRows(
    contentEntityIds: string[],
  ): Effect.Effect<ContentEntityLookupRow[], unknown> {
    return readByIdsEffect(contentEntityIds, (batch, signal) =>
      this.deps.db
        .from("content_entities")
        .select("id, type, user_id, external_id")
        .in("id", batch)
        .abortSignal(signal),
    );
  }

  listOwnedContentRows(params: {
    type: ContentEntityRow["type"];
    externalId: string;
    userId: string;
  }): Effect.Effect<{ id: string; isInLibrary: boolean }[], unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("content_entities")
        .select("id, user_content_entities(user_id)")
        .eq("type", params.type)
        .eq("external_id", params.externalId)
        .eq("user_id", params.userId)
        .eq("user_content_entities.user_id", params.userId)
        .order("created_at")
        .order("id")
        .abortSignal(signal),
    ).pipe(
      Effect.map((rows) =>
        rows.map((row) => ({
          id: row.id,
          isInLibrary: row.user_content_entities.length > 0,
        })),
      ),
    );
  }

  getStoredContentEntity(params: {
    contentEntityId?: string;
    type?: ContentEntityRow["type"];
    externalId?: string;
  }) {
    return storedEntities.getStoredContentEntity(this.deps.db, params);
  }

  loadSharedTwitterContentEntity(externalId: string) {
    return storedEntities.loadSharedTwitterContentEntity(
      this.deps.db,
      externalId,
    );
  }

  loadStoredQuotedLinkedInPost(contentEntityId?: string) {
    return storedEntities.loadStoredQuotedLinkedInPost(
      this.deps.db,
      contentEntityId,
    );
  }

  loadStoredQuotedTweet(contentEntityId?: string) {
    return storedEntities.loadStoredQuotedTweet(this.deps.db, contentEntityId);
  }

  async upsertContentEntity(params: {
    row: ContentEntityInsert;
    ignoreDuplicates?: boolean;
  }): Promise<void> {
    const row = isRecord(params.row.metadata)
      ? {
          ...params.row,
          metadata: (await offloadContentBodies({
            contentBodies: this.deps.contentBodies,
            contentEntityId: params.row.id,
            metadata: params.row.metadata,
          })) as Json,
        }
      : params.row;
    const { error } = await this.deps.db.from("content_entities").upsert(row, {
      onConflict: "id",
      ...(params.ignoreDuplicates ? { ignoreDuplicates: true } : {}),
    });

    if (error) throw error;
  }

  getLibraryEntryById(
    libraryEntryId: string,
  ): Effect.Effect<{ user_id: string; content_id: string } | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("user_content_entities")
        .select("user_id, content_id")
        .eq("id", libraryEntryId)
        .abortSignal(signal)
        .maybeSingle(),
    );
  }

  async findUserLibraryEntry(params: {
    userId: string;
    contentEntityId: string;
  }): Promise<{ id: string; content_id: string } | null> {
    const { data, error } = await this.deps.db
      .from("user_content_entities")
      .select("id, content_id")
      .eq("user_id", params.userId)
      .eq("content_id", params.contentEntityId)
      .maybeSingle();

    if (error) throw error;
    return data;
  }

  async listCanonicalSearchChunks(
    contentEntityId: string,
  ): Promise<Array<{ chunk_type: string; text: string }>> {
    const { data, error } = await this.deps.db
      .from("content_search_chunks")
      .select("chunk_type, text:chunk_text")
      .eq("content_entity_id", contentEntityId)
      .eq("strategy_key", "canonical-chunks")
      .eq("strategy_version", 1);

    if (error) throw error;
    return (data ?? []).map((row) => ({
      chunk_type: row.chunk_type,
      text: requireSearchChunkText(row),
    }));
  }

  async hasActiveLibraryAutoTaggingRule(userId: string): Promise<boolean> {
    const { data, error } = await this.deps.db
      .from("user_auto_tagging_rules")
      .select("id")
      .eq("user_id", userId)
      .eq("enabled", true)
      .limit(1);

    if (error) throw error;
    return (data?.length ?? 0) > 0;
  }

  listBulkImportChildStatuses(parentRequestId: string, source: string) {
    return contentProcessingRequests.listBulkImportChildStatuses(
      this.deps.db,
      parentRequestId,
      source,
    );
  }

  failQueuedBulkImportItems(params: {
    parentRequestId: string;
    source: string;
    message: string;
  }) {
    return contentProcessingRequests.failQueuedBulkImportItems(
      this.deps.db,
      params,
    );
  }

  listMediaTranscriptionRequests(params: {
    source: string;
    contentEntityId: string;
    userId?: string;
  }) {
    return contentProcessingRequests.listMediaTranscriptionRequests(
      this.deps.db,
      params,
    );
  }

  getLatestPdfIngestionSourcePath(contentEntityId: string) {
    return pdfIngestionJobs.getLatestPdfIngestionSourcePath(
      this.deps.db,
      contentEntityId,
    );
  }

  hasUnfinishedPdfIngestionJob(contentEntityId: string) {
    return pdfIngestionJobs.hasUnfinishedPdfIngestionJob(
      this.deps.db,
      contentEntityId,
    );
  }

  getFailureInboxContentEntity(contentEntityId: string) {
    return failureInbox.getFailureInboxContentEntity(
      this.deps.db,
      contentEntityId,
    );
  }

  upsertFailureInboxEntry(entry: FailedUrlInboxInsert) {
    return failureInbox.upsertFailureInboxEntry(this.deps.db, entry);
  }

  deleteFailureInboxEntry(params: {
    normalizedUrl: string;
    userId?: string | null;
  }) {
    return failureInbox.deleteFailureInboxEntry(this.deps.db, params);
  }

  getThreadSummarySelectorIds(params: {
    userId: string;
    threadId: string;
  }): Effect.Effect<string[], unknown> {
    const { db } = this.deps;
    return Effect.gen(function* () {
      const relationshipRows = yield* readPostgrestEffect((signal) =>
        db
          .from("content_entities_relationships")
          .select("target_id")
          .eq("source_id", params.threadId)
          .abortSignal(signal),
      );
      const targetIds = relationshipRows
        .map((row) => row.target_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0);

      const selectorRows = yield* readByIdsEffect(targetIds, (batch, signal) =>
        db
          .from("content_entities")
          .select("id, metadata")
          .in("id", batch)
          .eq("type", "selector")
          .eq("user_id", params.userId)
          .abortSignal(signal),
      );
      return selectorRows
        .filter(
          (row) =>
            isRecord(row.metadata) && row.metadata.selector_type === "summary",
        )
        .map((row) => row.id);
    });
  }

  /** Adds the link, or gives an existing one the time of this save. */
  saveSelectorTarget(params: { selectorId: string; targetId: string }) {
    return writePostgrestEffect(() =>
      this.deps.db.from("content_entities_relationships").upsert(
        {
          source_id: params.selectorId,
          target_id: params.targetId,
          relationship_type: "selector",
          // PostgreSQL reads "now" as its own time, so all links use one clock.
          created_at: "now",
        },
        { onConflict: "source_id,target_id,relationship_type" },
      ),
    );
  }

  /** The links of a selector to its pages, the last saved one first. */
  listSelectorTargets(selectorId: string) {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("content_entities_relationships")
        .select("id, created_at")
        .eq("source_id", selectorId)
        .eq("relationship_type", "selector")
        .order("created_at", { ascending: false })
        .abortSignal(signal),
    );
  }

  isInSeveralLibraries(contentEntityId: string) {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("user_content_entities")
        .select("user_id")
        .eq("content_id", contentEntityId)
        .limit(2)
        .abortSignal(signal),
    ).pipe(Effect.map((entries) => entries.length > 1));
  }

  /** Deletes the given links that nobody saved again since `savedBefore`. */
  deleteSelectorTargets(params: { linkIds: string[]; savedBefore: string }) {
    return writePostgrestEffect(() =>
      this.deps.db
        .from("content_entities_relationships")
        .delete()
        .in("id", params.linkIds)
        .lt("created_at", params.savedBefore),
    );
  }
}
