export type NamedEntityIndexingJobRow = {
  id: string;
  entity_id: string;
  user_id: string;
  indexing_generation_id: string;
  status: string;
  attempts: number;
  max_attempts: number;
};

export type ContentEntityRow = {
  id: string;
  type: string;
  metadata: unknown;
};

export type SearchChunkRow = {
  id: string;
  chunk_type: string;
  ordinal: number;
  text: string;
  metadata: unknown;
};

export type ExtractionBatchJobRow = {
  id: string;
  batch_index: number;
  units: unknown;
  attempts: number;
  max_attempts: number;
};

export type StagedMentionRow = {
  unit_id: string;
  mention_text: string;
  canonical_name_guess: string;
  kind: string;
  extraction_certainty: string;
};

export function isObjectRecord(
  value: unknown,
): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
