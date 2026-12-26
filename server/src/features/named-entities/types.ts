import type { Effect } from "effect";
import type {
  NamedEntityFilterCursor,
  NamedEntityFilterOptionsPage,
  NamedEntityExtractionCertainty,
  NamedEntityKind,
} from "@app/common/features/named-entities/types";

export type ExtractionClass = "small" | "medium" | "huge";

export type ExtractionUnit = {
  unitId: string;
  text: string;
  searchChunkId?: string;
  selectorContentEntityId?: string;
  metadata?: Record<string, unknown>;
};

export type ExtractedMention = {
  unitId: string;
  mentionText: string;
  canonicalNameGuess: string;
  kind: NamedEntityKind;
  extractionCertainty: NamedEntityExtractionCertainty;
};

export type NamedEntityExtractionPlan = {
  units: ExtractionUnit[];
  selectedUnits: ExtractionUnit[];
  unitsById: Map<string, ExtractionUnit>;
  batches: ExtractionUnit[][];
  extractionClass: ExtractionClass;
  chunkCount: number;
  totalChars: number;
  selectedChars: number;
  prefilterSkippedUnits: number;
  prefilterSkipReasons: Record<string, number>;
};

export type NamedEntityBatchLimits = {
  maxBatchChars?: number;
  maxBatchUnits?: number;
};

export type NamedEntityExtractionChunk = {
  type: string;
  text: string;
  metadata?: Record<string, unknown>;
  sourceContentEntityId?: string;
  searchChunkId?: string;
};

export type SkippedNamedEntityMentionReason =
  "ambiguous" | "insufficient_context" | "low_confidence";

export type ResolvedMention = ExtractedMention & {
  namedEntityId: string;
  canonicalName: string;
};

export type SkippedMention = ExtractedMention & {
  skipReason: SkippedNamedEntityMentionReason;
  candidateNamedEntityIds: string[];
  resolverRationale?: string;
};

export type ResolvedMentionsResult = {
  resolvedMentions: ResolvedMention[];
  skippedMentions: SkippedMention[];
};

export type ResolveNamedEntityMentionsParams = {
  userId: string;
  contentRow: Record<string, unknown>;
  mentions: ExtractedMention[];
  unitsById: Map<string, ExtractionUnit>;
};

export type PersistNamedEntityResolutionParams = {
  userId: string;
  contentEntityId: string;
  contentRow: Record<string, unknown>;
  unitsById: Map<string, ExtractionUnit>;
  resolvedMentions: ResolvedMention[];
  skippedMentions: SkippedMention[];
};

export interface NamedEntityResolutionWorkflow {
  resolveMentions(
    params: ResolveNamedEntityMentionsParams,
  ): Effect.Effect<ResolvedMentionsResult, unknown>;
  persistResolution(
    params: PersistNamedEntityResolutionParams,
  ): Effect.Effect<void, unknown>;
}

/** Hands one recorded job to the process that does named-entity indexing. */
export interface NamedEntityIndexingRunnerServiceInterface {
  start(input: { jobId: string }): Effect.Effect<void, unknown>;
}

export interface SearchNamedEntityFilterOptionsParams {
  userId: string;
  query?: string;
  limit?: number;
  cursor?: NamedEntityFilterCursor;
}

export interface SearchNamedEntityFilterOptionsLogicInterface {
  execute(
    params: SearchNamedEntityFilterOptionsParams,
  ): Effect.Effect<NamedEntityFilterOptionsPage, unknown>;
}

export interface QdrantAliasPointPayload {
  named_entity_id: string;
  alias: string;
  normalized_alias: string;
  alias_text: string;
  kind: string;
  extraction_certainty: string;
  is_primary: boolean;
}

export interface QdrantNamedEntityMentionInput {
  key: string;
  text: string;
  kind?: string | null;
}

export interface QdrantNamedEntityCandidateMatch {
  mentionKey: string;
  namedEntityId: string;
  matchedAlias: string;
  matchMethod: "exact" | "prefix" | "fuzzy";
  similarity: number;
}
