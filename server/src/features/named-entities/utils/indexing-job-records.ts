import type { NamedEntityIndexingStorageInterface } from "../storage/named-entity-indexing-storage";
import type { ExtractionUnit, NamedEntityExtractionChunk } from "../types";
import { parseBatchUnits } from "./extraction-batch-units";
import {
  isObjectRecord,
  type ExtractionBatchJobRow,
  type NamedEntityIndexingJobRow,
  type SearchChunkRow,
} from "./named-entity-indexing-types";

export async function loadClaimedExtractionJobs(params: {
  storage: Pick<NamedEntityIndexingStorageInterface, "claimExtractionJobs">;
  limit: number;
}): Promise<NamedEntityIndexingJobRow[]> {
  const rows = await params.storage.claimExtractionJobs(params.limit);
  return rows.map((row) => ({
    id: row.id,
    entity_id: row.entityId,
    user_id: row.userId,
    indexing_generation_id: row.indexingGenerationId,
    status: row.status,
    attempts: row.attempts,
    max_attempts: row.maxAttempts,
  }));
}

export async function loadClaimedResolutionJob(params: {
  storage: Pick<NamedEntityIndexingStorageInterface, "claimResolutionJob">;
}): Promise<NamedEntityIndexingJobRow | null> {
  const row = await params.storage.claimResolutionJob();
  return row
    ? {
        id: row.id,
        entity_id: row.entityId,
        user_id: row.userId,
        indexing_generation_id: row.indexingGenerationId,
        status: row.status,
        attempts: row.attempts,
        max_attempts: row.maxAttempts,
      }
    : null;
}

function getChunkRole(chunk: SearchChunkRow): string {
  const metadata = isObjectRecord(chunk.metadata) ? chunk.metadata : {};
  return typeof metadata.chunk_role === "string"
    ? metadata.chunk_role
    : "chunk";
}

function getSelectorContentEntityId(chunk: SearchChunkRow): string | undefined {
  const metadata = isObjectRecord(chunk.metadata) ? chunk.metadata : {};
  return typeof metadata.anchor_selector_content_id === "string"
    ? metadata.anchor_selector_content_id
    : undefined;
}

export async function loadSearchChunks(params: {
  storage: Pick<NamedEntityIndexingStorageInterface, "loadSearchChunks">;
  entityId: string;
}): Promise<NamedEntityExtractionChunk[]> {
  const rows = await params.storage.loadSearchChunks(params.entityId);
  return rows.map((row) => {
    const chunk: SearchChunkRow = {
      id: row.id,
      chunk_type: row.chunkType,
      ordinal: row.ordinal,
      text: row.text,
      metadata: row.metadata,
    };
    return {
      type: getChunkRole(chunk),
      text: chunk.text,
      metadata: isObjectRecord(chunk.metadata) ? chunk.metadata : undefined,
      searchChunkId: chunk.id,
      sourceContentEntityId: getSelectorContentEntityId(chunk),
    };
  });
}

export async function loadPendingExtractionBatches(params: {
  storage: Pick<
    NamedEntityIndexingStorageInterface,
    "loadPendingExtractionBatches"
  >;
  job: NamedEntityIndexingJobRow;
}): Promise<ExtractionBatchJobRow[]> {
  const rows = await params.storage.loadPendingExtractionBatches(params.job.id);
  return rows.map((row) => ({
    id: row.id,
    batch_index: row.batchIndex,
    units: row.units,
    attempts: row.attempts,
    max_attempts: row.maxAttempts,
  }));
}

export async function getBatchStatusCounts(params: {
  storage: Pick<
    NamedEntityIndexingStorageInterface,
    "loadExtractionBatchStatusCounts"
  >;
  job: NamedEntityIndexingJobRow;
}): Promise<Map<string, number>> {
  return params.storage.loadExtractionBatchStatusCounts(params.job.id);
}

export async function loadUnitsById(params: {
  storage: Pick<
    NamedEntityIndexingStorageInterface,
    "loadExtractionBatchUnits"
  >;
  job: NamedEntityIndexingJobRow;
}): Promise<Map<string, ExtractionUnit>> {
  const unitGroups = await params.storage.loadExtractionBatchUnits(
    params.job.id,
  );
  const units = unitGroups.flatMap(parseBatchUnits);
  return new Map(units.map((unit) => [unit.unitId, unit]));
}
