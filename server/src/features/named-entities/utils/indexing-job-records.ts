import { Effect } from "effect";
import type { ExtractionUnit, NamedEntityExtractionChunk } from "../types";
import { parseBatchUnits } from "./extraction-batch-units";
import {
  isObjectRecord,
  type ExtractionBatchJobRow,
  type NamedEntityIndexingJobRow,
  type SearchChunkRow,
} from "./named-entity-indexing-types";
import type { NamedEntityIndexingStorageInterface } from "../storage/types";

export function loadUnfinishedIndexingJob(params: {
  storage: Pick<
    NamedEntityIndexingStorageInterface,
    "loadUnfinishedIndexingJob"
  >;
  jobId: string;
}): Effect.Effect<NamedEntityIndexingJobRow | null, unknown> {
  return Effect.map(
    params.storage.loadUnfinishedIndexingJob(params.jobId),
    (row) =>
      row
        ? {
            id: row.id,
            entity_id: row.entityId,
            user_id: row.userId,
            indexing_generation_id: row.indexingGenerationId,
            status: row.status,
            attempts: row.attempts,
            max_attempts: row.maxAttempts,
          }
        : null,
  );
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

export function loadSearchChunks(params: {
  storage: Pick<NamedEntityIndexingStorageInterface, "loadSearchChunks">;
  entityId: string;
}): Effect.Effect<NamedEntityExtractionChunk[], unknown> {
  return Effect.map(params.storage.loadSearchChunks(params.entityId), (rows) =>
    rows.map((row) => {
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
    }),
  );
}

export function loadUnfinishedExtractionBatches(params: {
  storage: Pick<
    NamedEntityIndexingStorageInterface,
    "loadUnfinishedExtractionBatches"
  >;
  job: NamedEntityIndexingJobRow;
}): Effect.Effect<ExtractionBatchJobRow[], unknown> {
  return Effect.map(
    params.storage.loadUnfinishedExtractionBatches(params.job.id),
    (rows) =>
      rows.map((row) => ({
        id: row.id,
        batch_index: row.batchIndex,
        units: row.units,
        attempts: row.attempts,
        max_attempts: row.maxAttempts,
      })),
  );
}

export function loadUnitsById(params: {
  storage: Pick<
    NamedEntityIndexingStorageInterface,
    "loadExtractionBatchUnits"
  >;
  job: NamedEntityIndexingJobRow;
}): Effect.Effect<Map<string, ExtractionUnit>, unknown> {
  return Effect.flatMap(
    params.storage.loadExtractionBatchUnits(params.job.id),
    (unitGroups) =>
      Effect.try({
        try: () =>
          new Map(
            unitGroups
              .flatMap(parseBatchUnits)
              .map((unit) => [unit.unitId, unit]),
          ),
        catch: (error) => error,
      }),
  );
}
