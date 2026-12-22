import {
  isNamedEntityExtractionCertainty,
  normalizeNamedEntityText,
  type NamedEntityExtractionCertainty,
  type NamedEntityKind,
} from "@app/common/features/named-entities/types";
import type {
  NamedEntityIndexingStorageInterface,
  StagedMentionWrite,
} from "../storage/named-entity-indexing-storage";
import type { ExtractedMention, ExtractionUnit } from "../types";
import type {
  ExtractionBatchJobRow,
  NamedEntityIndexingJobRow,
  StagedMentionRow,
} from "./named-entity-indexing-types";

function mapStagedMention(row: StagedMentionRow): ExtractedMention | null {
  if (
    typeof row.unit_id !== "string" ||
    typeof row.mention_text !== "string" ||
    typeof row.canonical_name_guess !== "string" ||
    typeof row.kind !== "string" ||
    typeof row.extraction_certainty !== "string" ||
    !isNamedEntityExtractionCertainty(row.extraction_certainty)
  ) {
    return null;
  }
  return {
    unitId: row.unit_id,
    mentionText: row.mention_text,
    canonicalNameGuess: row.canonical_name_guess,
    kind: row.kind as NamedEntityKind,
    extractionCertainty:
      row.extraction_certainty as NamedEntityExtractionCertainty,
  };
}

export async function loadStagedMentions(params: {
  storage: Pick<NamedEntityIndexingStorageInterface, "loadStagedMentions">;
  job: NamedEntityIndexingJobRow;
}): Promise<ExtractedMention[]> {
  const rows = await params.storage.loadStagedMentions(params.job.id);
  return rows.flatMap((row) => {
    const mention = mapStagedMention({
      unit_id: row.unitId,
      mention_text: row.mentionText,
      canonical_name_guess: row.canonicalNameGuess,
      kind: row.kind,
      extraction_certainty: row.extractionCertainty,
    });
    return mention ? [mention] : [];
  });
}

export function buildStagedMentionRows({
  job,
  batchJob,
  units,
  mentions,
}: {
  job: NamedEntityIndexingJobRow;
  batchJob: ExtractionBatchJobRow;
  units: ExtractionUnit[];
  mentions: ExtractedMention[];
}): StagedMentionWrite[] {
  const unitsById = new Map(units.map((unit) => [unit.unitId, unit]));
  return mentions.flatMap((mention) => {
    const unit = unitsById.get(mention.unitId);
    if (!unit) {
      return [];
    }
    return [
      {
        parentJobId: job.id,
        batchJobId: batchJob.id,
        contentEntityId: job.entity_id,
        searchChunkId: unit.searchChunkId ?? null,
        selectorContentEntityId: unit.selectorContentEntityId ?? null,
        unitId: mention.unitId,
        mentionText: mention.mentionText,
        normalizedMention: normalizeNamedEntityText(mention.mentionText),
        canonicalNameGuess: mention.canonicalNameGuess,
        kind: mention.kind,
        extractionCertainty: mention.extractionCertainty,
      },
    ];
  });
}
