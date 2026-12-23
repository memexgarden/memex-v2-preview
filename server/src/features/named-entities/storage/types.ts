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

/** The signal of a caller that no longer needs the result of a read. */
export interface NamedEntityReadOptions {
  signal?: AbortSignal;
}

export interface NamedEntitiesStorageInterface {
  getUserNamedEntityIds(
    userId: string,
    options?: NamedEntityReadOptions,
  ): Promise<string[]>;
  getFilterOptions(
    params: {
      userId: string;
      limit: number;
      namedEntityIds?: string[] | null;
      cursor?: {
        associationCount: number;
        namedEntityId: string;
      } | null;
    },
    options?: NamedEntityReadOptions,
  ): Promise<NamedEntityFilterOptionRow[]>;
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
  clearContentAssociations(contentEntityId: string): Promise<string[]>;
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
  loadSearchChunks(entityId: string): Promise<SearchChunkRecord[]>;
  hasExtractionBatchJobs(parentJobId: string): Promise<boolean>;
  insertExtractionBatchJobs(records: ExtractionBatchJobRecord[]): Promise<void>;
  updateIndexingJob(
    jobId: string,
    update: NamedEntityIndexingJobUpdate,
  ): Promise<void>;
  updateExtractionBatchJob(
    batchJobId: string,
    update: ExtractionBatchJobUpdate,
  ): Promise<void>;
  clearStagedMentions(batchJobId: string): Promise<void>;
  insertStagedMentions(records: StagedMentionWrite[]): Promise<void>;
  loadPendingExtractionBatches(
    parentJobId: string,
  ): Promise<ExtractionBatchJob[]>;
  loadNextPendingExtractionBatchRetryAt(
    parentJobId: string,
    params?: { nullsFirst?: boolean },
  ): Promise<string | null>;
  resetRunningExtractionBatches(parentJobId: string): Promise<void>;
  loadExtractionBatchStatusCounts(
    parentJobId: string,
  ): Promise<Map<string, number>>;
  claimExtractionJobs(limit: number): Promise<NamedEntityIndexingJob[]>;
  claimResolutionJob(): Promise<NamedEntityIndexingJob | null>;
  loadStagedMentions(parentJobId: string): Promise<StagedMentionRecord[]>;
  loadExtractionBatchUnits(parentJobId: string): Promise<unknown[]>;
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
  ensureCollection(options?: { force?: boolean }): Promise<void>;
  upsertAliases(aliases: QdrantNamedEntityAliasRecord[]): Promise<void>;
  deleteByAliasIds(aliasIds: string[]): Promise<void>;
  deleteByNamedEntityIds(namedEntityIds: string[]): Promise<void>;
  retrieveAliasPayloads(
    aliasIds: string[],
  ): Promise<Map<string, QdrantAliasPointPayload>>;
  scrollAliasIds(params?: {
    offset?: string | number | null;
    limit?: number;
  }): Promise<{ ids: string[]; nextOffset: string | number | null }>;
  countPoints(): Promise<number>;
  /**
   * Matches query mentions against scoped Qdrant aliases. Prefix matches
   * require a length of at least 3. Fuzzy matches require a length of at
   * least 4 and a trigram similarity of at least 0.45. Results sort by
   * match method, then similarity, then alias.
   */
  matchQueryMentions(
    params: {
      mentions: QdrantNamedEntityMentionInput[];
      permittedEntityIds: string[];
      maxCandidatesPerMention?: number;
    },
    options?: NamedEntityReadOptions,
  ): Promise<QdrantNamedEntityCandidateMatch[]>;
  matchFilterQuery(
    params: {
      query: string;
      permittedEntityIds: string[];
      limit?: number;
    },
    options?: NamedEntityReadOptions,
  ): Promise<string[]>;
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
