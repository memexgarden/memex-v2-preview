import type { Effect } from "effect";
import type {
  NamedEntityKind,
  NamedEntityExtractionCertainty,
} from "@app/common/features/named-entities/types";
import type { Database } from "@app/common/features/core/database/database.types";
import type {
  QdrantAliasPointPayload,
  QdrantNamedEntityMentionInput,
  QdrantNamedEntityCandidateMatch,
} from "../types";

export interface NamedEntitiesStorageInterface {
  getUserNamedEntityIds(userId: string): Effect.Effect<string[], unknown>;
  getFilterOptions(params: {
    userId: string;
    limit: number;
    namedEntityIds?: string[] | null;
    cursor?: {
      associationCount: number;
      namedEntityId: string;
    } | null;
  }): Effect.Effect<NamedEntityFilterOptionRow[], unknown>;
  findCandidatesByAliases(
    normalizedAliases: string[],
  ): Promise<Map<string, NamedEntityCandidateRecord[]>>;
  findOrCreateByPrimaryAlias(params: {
    canonicalName: string;
    kind: NamedEntityKind;
    normalizedPrimaryAlias: string;
    extractionCertainty: NamedEntityExtractionCertainty;
  }): Promise<NamedEntityCandidateRecord[]>;
  findPrimaryAliasRecords(params: {
    candidates: NamedEntityCandidateRecord[];
    normalizedPrimaryAlias: string;
    kind: NamedEntityKind;
  }): Promise<
    Array<{
      id: string;
      namedEntityId: string;
      alias: string;
      normalizedAlias: string;
      kind: NamedEntityKind;
      extractionCertainty: string;
      isPrimary: boolean;
    }>
  >;
  upsertAlias(params: {
    namedEntityId: string;
    alias: string;
    normalizedAlias: string;
    extractionCertainty: NamedEntityExtractionCertainty;
    isPrimary: boolean;
  }): Promise<{
    id: string;
    namedEntityId: string;
    alias: string;
    normalizedAlias: string;
    kind: NamedEntityKind;
    extractionCertainty: string;
    isPrimary: boolean;
  } | null>;
  clearSkippedMentions(contentEntityId: string): Promise<void>;
  insertSkippedMentions(
    records: NamedEntitySkippedMentionRecord[],
  ): Promise<void>;
  getContentEntityRollups(
    contentEntityId: string,
  ): Effect.Effect<ContentEntityNamedEntityRecord[], unknown>;
  deleteContentEntityRollups(params: {
    contentEntityId: string;
    namedEntityIds: string[];
  }): Effect.Effect<void, unknown>;
  clearEvidence(contentEntityId: string): Effect.Effect<void, unknown>;
  upsertContentEntityRollups(
    records: ContentEntityNamedEntityRecord[],
  ): Promise<void>;
  insertEvidence(records: NamedEntityEvidenceRecord[]): Promise<void>;
  refreshUserRollupsForContent(params: {
    contentEntityId: string;
    namedEntityIds: string[];
  }): Promise<void>;
}

export type NamedEntityFilterOptionRow = {
  id: string;
  name: string;
  normalized_name: string;
  kind: string;
  description: string | null;
  association_count: number;
};

export type NamedEntityCandidateRecord = {
  id: string;
  canonicalName: string;
  kind: NamedEntityKind;
  description?: string;
  disambiguationHint?: string;
};

export type NamedEntitySkippedMentionRecord = {
  contentEntityId: string;
  searchChunkId: string | null;
  selectorContentEntityId: string | null;
  mentionText: string;
  normalizedMention: string;
  kind: NamedEntityKind;
  skipReason: string;
  candidateNamedEntityIds: string[];
  resolverRationale: string | null;
  extractionCertainty: NamedEntityExtractionCertainty;
  indexingGenerationId: string | null;
};

export type ContentEntityNamedEntityRecord = {
  contentEntityId: string;
  namedEntityId: string;
  extractionCertainty: NamedEntityExtractionCertainty;
  evidenceCount: number;
};

export type NamedEntityEvidenceRecord = {
  contentEntityId: string;
  searchChunkId: string;
  selectorContentEntityId: string | null;
  namedEntityId: string;
  mentionText: string;
  normalizedMention: string;
  extractionCertainty: NamedEntityExtractionCertainty;
};

export interface NamedEntityIndexingStorageInterface {
  loadContentEntity(entityId: string): Promise<ContentEntityRecord | null>;
  updateContentEntityMetadata(params: {
    entityId: string;
    indexingGenerationId: string;
    metadata: Record<string, unknown>;
  }): Promise<void>;
  loadSearchChunks(
    entityId: string,
  ): Effect.Effect<SearchChunkRecord[], unknown>;
  hasExtractionBatchJobs(parentJobId: string): Promise<boolean>;
  insertExtractionBatchJobs(records: ExtractionBatchJobRecord[]): Promise<void>;
  /** Null when the job does not exist or already ended. */
  loadUnfinishedIndexingJob(
    jobId: string,
  ): Effect.Effect<NamedEntityIndexingJob | null, unknown>;
  listUnfinishedIndexingJobIds(params: {
    updatedSince: string;
  }): Effect.Effect<string[], unknown>;
  /**
   * False when the job already ended, so work of an older generation cannot
   * reopen a job that a newer one cancelled.
   */
  updateUnfinishedIndexingJob(
    jobId: string,
    update: NamedEntityIndexingJobUpdate,
  ): Effect.Effect<boolean, unknown>;
  updateExtractionBatchJob(
    batchJobId: string,
    update: ExtractionBatchJobUpdate,
  ): Promise<void>;
  clearStagedMentions(batchJobId: string): Promise<void>;
  insertStagedMentions(records: StagedMentionWrite[]): Promise<void>;
  loadUnfinishedExtractionBatches(
    parentJobId: string,
  ): Effect.Effect<ExtractionBatchJob[], unknown>;
  loadStagedMentions(parentJobId: string): Promise<StagedMentionRecord[]>;
  loadExtractionBatchUnits(
    parentJobId: string,
  ): Effect.Effect<unknown[], unknown>;
}

export type ContentEntityRecord = {
  id: string;
  type: string;
  metadata: unknown;
};

export type SearchChunkRecord = {
  id: string;
  chunkType: string;
  ordinal: number;
  text: string;
  metadata: unknown;
};

export type ExtractionBatchJobRecord = {
  parentJobId: string;
  contentEntityId: string;
  userId: string;
  batchIndex: number;
  units: unknown;
  status: string;
  attempts: number;
  maxAttempts: number;
};

export type NamedEntityIndexingJobUpdate =
  Database["public"]["Tables"]["named_entity_indexing_jobs"]["Update"];

export type ExtractionBatchJobUpdate =
  Database["public"]["Tables"]["named_entity_extraction_batch_jobs"]["Update"];

export type StagedMentionWrite = {
  parentJobId: string;
  batchJobId: string;
  contentEntityId: string;
  searchChunkId: string | null;
  selectorContentEntityId: string | null;
  unitId: string;
  mentionText: string;
  normalizedMention: string;
  canonicalNameGuess: string;
  kind: string;
  extractionCertainty: string;
};

export type ExtractionBatchJob = {
  id: string;
  batchIndex: number;
  units: unknown;
  attempts: number;
  maxAttempts: number;
};

export type NamedEntityIndexingJob = {
  id: string;
  entityId: string;
  userId: string;
  indexingGenerationId: string;
  status: string;
  attempts: number;
  maxAttempts: number;
};

export type StagedMentionRecord = {
  unitId: string;
  mentionText: string;
  canonicalNameGuess: string;
  kind: string;
  extractionCertainty: string;
};

export interface QdrantNamedEntitiesStorageInterface {
  getCollectionName(): string;
  ensureCollection(options?: { force?: boolean }): Effect.Effect<void, unknown>;
  upsertAliases(
    aliases: QdrantNamedEntityAliasRecord[],
  ): Effect.Effect<void, unknown>;
  deleteByAliasIds(aliasIds: string[]): Effect.Effect<void, unknown>;
  deleteByNamedEntityIds(
    namedEntityIds: string[],
  ): Effect.Effect<void, unknown>;
  retrieveAliasPayloads(
    aliasIds: string[],
  ): Effect.Effect<Map<string, QdrantAliasPointPayload>, unknown>;
  scrollAliasIds(params?: {
    offset?: string | number | null;
    limit?: number;
  }): Effect.Effect<
    { ids: string[]; nextOffset: string | number | null },
    unknown
  >;
  countPoints(): Effect.Effect<number, unknown>;
  /**
   * Matches query mentions against scoped Qdrant aliases. Prefix matches
   * require a length of at least 3. Fuzzy matches require a length of at
   * least 4 and a trigram similarity of at least 0.45. Results sort by
   * match method, then similarity, then alias.
   */
  matchQueryMentions(params: {
    mentions: QdrantNamedEntityMentionInput[];
    permittedEntityIds: string[];
    maxCandidatesPerMention?: number;
  }): Effect.Effect<QdrantNamedEntityCandidateMatch[], unknown>;
  matchFilterQuery(params: {
    query: string;
    permittedEntityIds: string[];
    limit?: number;
  }): Effect.Effect<string[], unknown>;
}

export interface QdrantNamedEntityAliasRecord {
  id: string;
  namedEntityId: string;
  alias: string;
  normalizedAlias: string;
  kind: string;
  extractionCertainty: string;
  isPrimary: boolean;
}
