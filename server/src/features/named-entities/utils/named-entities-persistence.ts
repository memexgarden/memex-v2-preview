import { Effect } from "effect";
import {
  getNamedEntityExtractionCertaintyRank,
  normalizeNamedEntityText,
  type NamedEntityExtractionCertainty,
} from "@app/common/features/named-entities/types";
import { attempt, databaseStep } from "../../core/utils/attempt";
import type { PersistNamedEntityResolutionParams } from "../types";
import type {
  ContentEntityNamedEntityRecord,
  NamedEntitiesStorageInterface,
  NamedEntityEvidenceRecord,
  NamedEntitySkippedMentionRecord,
} from "../storage/types";

/**
 * Replaces the entities of the content. The old links go last: they are the
 * only record of the entities whose user counts must change, so a run after a
 * failure still finds them.
 */
export function persistNamedEntityResolution({
  namedEntitiesStorage: storage,
  ...params
}: PersistNamedEntityResolutionParams & {
  namedEntitiesStorage: NamedEntitiesStorageInterface;
}): Effect.Effect<void, unknown> {
  const { contentEntityId } = params;
  return Effect.gen(function* () {
    const previous = yield* attempt(() =>
      storage.getContentEntityRollups(contentEntityId),
    );
    const evidence = buildEvidenceRows(params);
    const current = buildRollupRows(params, evidence);
    const skippedMentions = buildSkippedMentionRows(params);

    yield* attempt(() => storage.clearSkippedMentions(contentEntityId));
    if (skippedMentions.length > 0) {
      yield* attempt(() => storage.insertSkippedMentions(skippedMentions));
    }
    if (current.length > 0) {
      yield* attempt(() => storage.upsertContentEntityRollups(current));
    }
    yield* attempt(() => storage.clearEvidence(contentEntityId));
    if (evidence.length > 0) {
      yield* attempt(() => storage.insertEvidence(evidence));
    }

    const currentIds = new Set(current.map((row) => row.namedEntityId));
    const removed = previous.filter(
      (row) => !currentIds.has(row.namedEntityId),
    );
    const affectedIds = [
      ...removed.map((row) => row.namedEntityId),
      ...currentIds,
    ];
    if (affectedIds.length === 0) return;
    yield* Effect.gen(function* () {
      if (removed.length > 0) {
        yield* attempt(() =>
          storage.deleteContentEntityRollups({
            contentEntityId,
            namedEntityIds: removed.map((row) => row.namedEntityId),
          }),
        );
      }
      yield* databaseStep(() =>
        storage.refreshUserRollupsForContent({
          contentEntityId,
          namedEntityIds: affectedIds,
        }),
      );
    }).pipe(
      // The next run needs the old links again. The first error stays.
      Effect.tapError(() =>
        removed.length === 0
          ? Effect.void
          : databaseStep(() =>
              storage.upsertContentEntityRollups(removed),
            ).pipe(Effect.ignore),
      ),
      Effect.uninterruptible,
    );
  });
}

function buildEvidenceRows(
  params: PersistNamedEntityResolutionParams,
): NamedEntityEvidenceRecord[] {
  const evidenceRowsByKey = new Map<string, NamedEntityEvidenceRecord>();
  for (const mention of params.resolvedMentions) {
    const unit = params.unitsById.get(mention.unitId);
    if (!unit) {
      continue;
    }
    if (!unit.searchChunkId) {
      continue;
    }
    const normalizedMention = normalizeNamedEntityText(mention.mentionText);
    const key = [
      params.contentEntityId,
      unit.searchChunkId,
      mention.namedEntityId,
      normalizedMention,
    ].join(":");
    const row = {
      contentEntityId: params.contentEntityId,
      searchChunkId: unit.searchChunkId,
      selectorContentEntityId: unit.selectorContentEntityId ?? null,
      namedEntityId: mention.namedEntityId,
      mentionText: mention.mentionText,
      normalizedMention,
      extractionCertainty: mention.extractionCertainty,
    };
    const existing = evidenceRowsByKey.get(key);
    if (
      !existing ||
      getNamedEntityExtractionCertaintyRank(row.extractionCertainty) >
        getNamedEntityExtractionCertaintyRank(existing.extractionCertainty)
    ) {
      evidenceRowsByKey.set(key, row);
    }
  }
  return [...evidenceRowsByKey.values()];
}

function buildRollupRows(
  params: PersistNamedEntityResolutionParams,
  evidenceRows: NamedEntityEvidenceRecord[],
): ContentEntityNamedEntityRecord[] {
  const grouped = new Map<
    string,
    {
      extractionCertainty: NamedEntityExtractionCertainty;
      evidenceCount: number;
    }
  >();
  const evidenceCountByNamedEntityId = new Map<string, number>();
  for (const evidenceRow of evidenceRows) {
    evidenceCountByNamedEntityId.set(
      evidenceRow.namedEntityId,
      (evidenceCountByNamedEntityId.get(evidenceRow.namedEntityId) ?? 0) + 1,
    );
  }
  for (const mention of params.resolvedMentions) {
    if (!params.unitsById.has(mention.unitId)) continue;
    const existing = grouped.get(mention.namedEntityId) ?? {
      extractionCertainty: mention.extractionCertainty,
      evidenceCount: 0,
    };
    if (
      getNamedEntityExtractionCertaintyRank(mention.extractionCertainty) >
      getNamedEntityExtractionCertaintyRank(existing.extractionCertainty)
    ) {
      existing.extractionCertainty = mention.extractionCertainty;
    }
    existing.evidenceCount =
      evidenceCountByNamedEntityId.get(mention.namedEntityId) ?? 0;
    grouped.set(mention.namedEntityId, existing);
  }

  return [...grouped.entries()].map(([namedEntityId, row]) => ({
    contentEntityId: params.contentEntityId,
    namedEntityId,
    extractionCertainty: row.extractionCertainty,
    evidenceCount: row.evidenceCount,
  }));
}

function buildSkippedMentionRows(
  params: PersistNamedEntityResolutionParams,
): NamedEntitySkippedMentionRecord[] {
  const indexingGenerationId =
    typeof params.contentRow.named_entity_generation_id === "string"
      ? params.contentRow.named_entity_generation_id
      : null;
  return params.skippedMentions.flatMap((mention) => {
    const unit = params.unitsById.get(mention.unitId);
    if (!unit) {
      return [];
    }
    return [
      {
        contentEntityId: params.contentEntityId,
        searchChunkId: unit.searchChunkId ?? null,
        selectorContentEntityId: unit.selectorContentEntityId ?? null,
        mentionText: mention.mentionText,
        normalizedMention: normalizeNamedEntityText(mention.mentionText),
        kind: mention.kind,
        skipReason: mention.skipReason,
        candidateNamedEntityIds: mention.candidateNamedEntityIds,
        resolverRationale: mention.resolverRationale ?? null,
        extractionCertainty: mention.extractionCertainty,
        indexingGenerationId,
      },
    ];
  });
}
