import { Effect } from "effect";
import type {
  Database,
  Json,
} from "@app/common/features/core/database/database.types";
import { requireSearchChunkText } from "@app/common/features/core/utils/search/search-chunk-text";
import type { BackendDatabaseClient } from "../../core/database/database";
import {
  READ_PAGE_SIZE,
  readAllRowsEffect,
} from "../../core/storage/backend-read-query";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type {
  ContentEntityRecord,
  SearchChunkRecord,
  ExtractionBatchJobRecord,
  NamedEntityIndexingJobUpdate,
  ExtractionBatchJobUpdate,
  StagedMentionWrite,
  ExtractionBatchJob,
  NamedEntityIndexingJob,
  StagedMentionRecord,
} from "./types";

type ExtractionBatchJobInsert =
  Database["public"]["Tables"]["named_entity_extraction_batch_jobs"]["Insert"];

type StagedMentionInsert =
  Database["public"]["Tables"]["named_entity_staged_mentions"]["Insert"];

const STAGED_MENTIONS_PAGE_SIZE = 1000;
const UNFINISHED_JOBS_PAGE_SIZE = 1000;
const UNFINISHED_JOB_STATUSES = [
  "pending_extraction",
  "extracting",
  "pending_resolution",
  "resolving",
];

export class NamedEntityIndexingStorage {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  async loadContentEntity(
    entityId: string,
  ): Promise<ContentEntityRecord | null> {
    const { data, error } = await this.deps.db
      .from("content_entities")
      .select("id, type, metadata")
      .eq("id", entityId)
      .maybeSingle();
    if (error) {
      throw error;
    }
    return data
      ? { id: data.id, type: data.type, metadata: data.metadata }
      : null;
  }

  async updateContentEntityMetadata(params: {
    entityId: string;
    indexingGenerationId: string;
    metadata: Record<string, unknown>;
  }): Promise<void> {
    const { error } = await this.deps.db
      .from("content_entities")
      .update({ metadata: params.metadata as Json })
      .eq("id", params.entityId)
      .eq("metadata->>named_entity_generation_id", params.indexingGenerationId);
    if (error) {
      throw error;
    }
  }

  loadSearchChunks(entityId: string): Promise<SearchChunkRecord[]> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const rows = yield* readAllRowsEffect(({ afterId, signal }) =>
          this.deps.db
            .from("content_search_chunks")
            .select("id, chunk_type, ordinal, text:chunk_text, metadata")
            .eq("content_entity_id", entityId)
            .gt("id", afterId)
            .order("id")
            .limit(READ_PAGE_SIZE)
            .abortSignal(signal),
        );
        return yield* Effect.try({
          try: () =>
            rows
              .toSorted((left, right) => left.ordinal - right.ordinal)
              .map((row) => ({
                id: row.id,
                chunkType: row.chunk_type,
                ordinal: row.ordinal,
                text: requireSearchChunkText(row),
                metadata: row.metadata,
              })),
          catch: (error) => error,
        });
      }),
    );
  }

  async hasExtractionBatchJobs(parentJobId: string): Promise<boolean> {
    const { data, error } = await this.deps.db
      .from("named_entity_extraction_batch_jobs")
      .select("id")
      .eq("parent_job_id", parentJobId)
      .limit(1);
    if (error) {
      throw error;
    }
    return (data?.length ?? 0) > 0;
  }

  async insertExtractionBatchJobs(
    records: ExtractionBatchJobRecord[],
  ): Promise<void> {
    const rows: ExtractionBatchJobInsert[] = records.map((record) => ({
      parent_job_id: record.parentJobId,
      content_entity_id: record.contentEntityId,
      user_id: record.userId,
      batch_index: record.batchIndex,
      units: record.units as Json,
      status: record.status,
      attempts: record.attempts,
      max_attempts: record.maxAttempts,
    }));
    const { error } = await this.deps.db
      .from("named_entity_extraction_batch_jobs")
      .insert(rows);
    if (error) {
      throw error;
    }
  }

  loadUnfinishedIndexingJob(
    jobId: string,
  ): Effect.Effect<NamedEntityIndexingJob | null, unknown> {
    return Effect.tryPromise({
      try: async (signal) => {
        const { data, error } = await this.deps.db
          .from("named_entity_indexing_jobs")
          .select(
            "id, entity_id, user_id, indexing_generation_id, status, attempts, max_attempts",
          )
          .eq("id", jobId)
          .in("status", UNFINISHED_JOB_STATUSES)
          .abortSignal(signal)
          .maybeSingle();
        if (error) {
          throw error;
        }
        return data
          ? {
              id: data.id,
              entityId: data.entity_id,
              userId: data.user_id,
              indexingGenerationId: data.indexing_generation_id,
              status: data.status,
              attempts: data.attempts,
              maxAttempts: data.max_attempts,
            }
          : null;
      },
      catch: (error) => error,
    });
  }

  listUnfinishedIndexingJobIds(params: {
    updatedSince: string;
  }): Effect.Effect<string[], unknown> {
    return Effect.tryPromise({
      try: async (signal) => {
        const ids: string[] = [];
        for (;;) {
          let query = this.deps.db
            .from("named_entity_indexing_jobs")
            .select("id")
            .in("status", UNFINISHED_JOB_STATUSES)
            .gte("updated_at", params.updatedSince)
            .order("id", { ascending: true })
            .limit(UNFINISHED_JOBS_PAGE_SIZE);
          const afterId = ids.at(-1);
          if (afterId !== undefined) {
            query = query.gt("id", afterId);
          }
          const { data, error } = await query.abortSignal(signal);
          if (error) {
            throw error;
          }
          // The server can cap a page below the requested limit.
          if (!data?.length) {
            return ids;
          }
          ids.push(...data.map((row) => row.id));
        }
      },
      catch: (error) => error,
    });
  }

  updateUnfinishedIndexingJob(
    jobId: string,
    update: NamedEntityIndexingJobUpdate,
  ): Effect.Effect<boolean, unknown> {
    return Effect.tryPromise({
      try: async () => {
        const { data, error } = await this.deps.db
          .from("named_entity_indexing_jobs")
          .update(update)
          .eq("id", jobId)
          .in("status", UNFINISHED_JOB_STATUSES)
          .select("id");
        if (error) {
          throw error;
        }
        return (data?.length ?? 0) > 0;
      },
      catch: (error) => error,
    });
  }

  async updateExtractionBatchJob(
    batchJobId: string,
    update: ExtractionBatchJobUpdate,
  ): Promise<void> {
    const { error } = await this.deps.db
      .from("named_entity_extraction_batch_jobs")
      .update(update)
      .eq("id", batchJobId);
    if (error) {
      throw error;
    }
  }

  async clearStagedMentions(batchJobId: string): Promise<void> {
    const { error } = await this.deps.db
      .from("named_entity_staged_mentions")
      .delete()
      .eq("batch_job_id", batchJobId);
    if (error) {
      throw error;
    }
  }

  async insertStagedMentions(records: StagedMentionWrite[]): Promise<void> {
    const rows: StagedMentionInsert[] = records.map((record) => ({
      parent_job_id: record.parentJobId,
      batch_job_id: record.batchJobId,
      content_entity_id: record.contentEntityId,
      search_chunk_id: record.searchChunkId,
      selector_content_entity_id: record.selectorContentEntityId,
      unit_id: record.unitId,
      mention_text: record.mentionText,
      normalized_mention: record.normalizedMention,
      canonical_name_guess: record.canonicalNameGuess,
      kind: record.kind,
      extraction_certainty: record.extractionCertainty,
    }));
    const { error } = await this.deps.db
      .from("named_entity_staged_mentions")
      .insert(rows);
    if (error) {
      throw error;
    }
  }

  loadUnfinishedExtractionBatches(
    parentJobId: string,
  ): Effect.Effect<ExtractionBatchJob[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const rows = yield* readAllRowsEffect(({ afterId, signal }) =>
        this.deps.db
          .from("named_entity_extraction_batch_jobs")
          .select("id, batch_index, units, attempts, max_attempts")
          .eq("parent_job_id", parentJobId)
          .neq("status", "completed")
          .gt("id", afterId)
          .order("id")
          .limit(READ_PAGE_SIZE)
          .abortSignal(signal),
      );
      return rows
        .toSorted((left, right) => left.batch_index - right.batch_index)
        .map((row) => ({
          id: row.id,
          batchIndex: row.batch_index,
          units: row.units,
          attempts: row.attempts,
          maxAttempts: row.max_attempts,
        }));
    });
  }

  async loadStagedMentions(
    parentJobId: string,
  ): Promise<StagedMentionRecord[]> {
    const mentions: StagedMentionRecord[] = [];
    let afterId: string | undefined;
    for (;;) {
      let query = this.deps.db
        .from("named_entity_staged_mentions")
        .select(
          "id, unit_id, mention_text, canonical_name_guess, kind, extraction_certainty",
        )
        .eq("parent_job_id", parentJobId)
        .order("id", { ascending: true })
        .limit(STAGED_MENTIONS_PAGE_SIZE);
      if (afterId !== undefined) {
        query = query.gt("id", afterId);
      }
      const { data, error } = await query;
      if (error) {
        throw error;
      }
      // The server can cap a page below the requested limit.
      if (!data?.length) {
        return mentions;
      }
      for (const row of data) {
        mentions.push({
          unitId: row.unit_id,
          mentionText: row.mention_text,
          canonicalNameGuess: row.canonical_name_guess,
          kind: row.kind,
          extractionCertainty: row.extraction_certainty,
        });
        afterId = row.id;
      }
    }
  }

  loadExtractionBatchUnits(parentJobId: string): Promise<unknown[]> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const rows = yield* readAllRowsEffect(({ afterId, signal }) =>
          this.deps.db
            .from("named_entity_extraction_batch_jobs")
            .select("id, batch_index, units")
            .eq("parent_job_id", parentJobId)
            .gt("id", afterId)
            .order("id")
            .limit(READ_PAGE_SIZE)
            .abortSignal(signal),
        );
        return rows
          .toSorted((left, right) => left.batch_index - right.batch_index)
          .map((row) => row.units);
      }),
    );
  }
}
