import { Effect } from "effect";
import {
  normalizeNamedEntityText,
  type NamedEntityExtractionCertainty,
  type NamedEntityKind,
} from "@app/common/features/named-entities/types";
import { attempt } from "../../core/utils/attempt";
import type { ExtractedMention } from "../types";
import type { NamedEntityCandidate } from "./named-entities-resolution-types";
import type {
  NamedEntitiesStorageInterface,
  QdrantNamedEntitiesStorageInterface,
} from "../storage/types";

type NamedEntityAliasIndex = Pick<
  QdrantNamedEntitiesStorageInterface,
  "upsertAliases"
>;

export const loadCandidatesForMentions = Effect.fnUntraced(function* (params: {
  storage: Pick<NamedEntitiesStorageInterface, "findCandidatesByAliases">;
  mentions: ExtractedMention[];
}): Effect.fn.Return<Map<string, NamedEntityCandidate[]>, unknown> {
  const lookupValues = Array.from(
    new Set(
      params.mentions.flatMap((mention) => [
        normalizeNamedEntityText(mention.mentionText),
        normalizeNamedEntityText(mention.canonicalNameGuess),
      ]),
    ),
  ).filter((value) => value.length > 0);
  const candidatesByLookup = yield* attempt(() =>
    params.storage.findCandidatesByAliases(lookupValues),
  );

  const candidatesByMentionKey = new Map<string, NamedEntityCandidate[]>();
  for (const mention of params.mentions) {
    const mentionLookup = normalizeNamedEntityText(mention.mentionText);
    const canonicalLookup = normalizeNamedEntityText(
      mention.canonicalNameGuess,
    );
    candidatesByMentionKey.set(
      getMentionLookupKey(mention),
      dedupeCandidates([
        ...(candidatesByLookup.get(mentionLookup) ?? []),
        ...(candidatesByLookup.get(canonicalLookup) ?? []),
      ]),
    );
  }

  return candidatesByMentionKey;
});

export function getMentionLookupKey(mention: ExtractedMention): string {
  return `${mention.unitId}:${normalizeNamedEntityText(mention.mentionText)}:${mention.kind}`;
}

export function getCandidatesForMention(params: {
  mention: ExtractedMention;
  candidatesByMentionKey: Map<string, NamedEntityCandidate[]>;
  runtimeCandidatesByLookup: Map<string, NamedEntityCandidate[]>;
}): NamedEntityCandidate[] {
  const mentionLookup = normalizeNamedEntityText(params.mention.mentionText);
  const canonicalLookup = normalizeNamedEntityText(
    params.mention.canonicalNameGuess,
  );
  return dedupeCandidates([
    ...(params.candidatesByMentionKey.get(
      getMentionLookupKey(params.mention),
    ) ?? []),
    ...(params.runtimeCandidatesByLookup.get(mentionLookup) ?? []),
    ...(params.runtimeCandidatesByLookup.get(canonicalLookup) ?? []),
  ]);
}

export function addRuntimeCandidateAliases(params: {
  runtimeCandidatesByLookup: Map<string, NamedEntityCandidate[]>;
  candidate: NamedEntityCandidate;
  aliases: string[];
}): void {
  for (const alias of params.aliases) {
    const normalizedAlias = normalizeNamedEntityText(alias);
    if (normalizedAlias.length === 0) {
      continue;
    }
    const candidates =
      params.runtimeCandidatesByLookup.get(normalizedAlias) ?? [];
    if (!candidates.some((candidate) => candidate.id === params.candidate.id)) {
      candidates.push(params.candidate);
    }
    params.runtimeCandidatesByLookup.set(normalizedAlias, candidates);
  }
}

function dedupeCandidates(
  candidates: NamedEntityCandidate[],
): NamedEntityCandidate[] {
  return [
    ...new Map(
      candidates.map((candidate) => [candidate.id, candidate]),
    ).values(),
  ];
}

export function getAmbiguousResolutionRequestKey(params: {
  mention: ExtractedMention;
  candidates: NamedEntityCandidate[];
}): string {
  return `${getMentionLookupKey(params.mention)}:${getCandidateSetKey(params.candidates)}`;
}

export function getAmbiguousResolutionCacheKey(params: {
  mention: ExtractedMention;
  candidates: NamedEntityCandidate[];
}): string {
  return [
    params.mention.unitId,
    normalizeNamedEntityText(params.mention.mentionText),
    normalizeNamedEntityText(params.mention.canonicalNameGuess),
    params.mention.kind,
    getCandidateSetKey(params.candidates),
  ].join(":");
}

function getCandidateSetKey(candidates: NamedEntityCandidate[]): string {
  return candidates
    .map((candidate) => candidate.id)
    .sort()
    .join(",");
}

/** A stop waits until a new entity is also in the alias index. */
export const findOrCreateNamedEntityByPrimaryAlias = Effect.fnUntraced(
  function* (params: {
    storage: Pick<
      NamedEntitiesStorageInterface,
      "findOrCreateByPrimaryAlias" | "findPrimaryAliasRecords"
    >;
    aliases: NamedEntityAliasIndex | undefined;
    canonicalName: string;
    kind: NamedEntityKind;
    extractionCertainty: NamedEntityExtractionCertainty;
  }): Effect.fn.Return<NamedEntityCandidate[], unknown> {
    const normalizedPrimaryAlias = normalizeNamedEntityText(
      params.canonicalName,
    );
    if (normalizedPrimaryAlias.length === 0) {
      return [];
    }

    const candidates = yield* attempt(() =>
      params.storage.findOrCreateByPrimaryAlias({
        canonicalName: params.canonicalName,
        kind: params.kind,
        normalizedPrimaryAlias,
        extractionCertainty: params.extractionCertainty,
      }),
    );
    if (params.aliases && candidates.length > 0) {
      const records = yield* attempt(() =>
        params.storage.findPrimaryAliasRecords({
          candidates,
          normalizedPrimaryAlias,
          kind: params.kind,
        }),
      );
      if (records.length > 0) {
        yield* params.aliases.upsertAliases(records);
      }
    }
    return candidates;
  },
  Effect.uninterruptible,
);

export const findOrCreateSingleNamedEntityByPrimaryAlias = Effect.fnUntraced(
  function* (params: {
    storage: Pick<
      NamedEntitiesStorageInterface,
      "findOrCreateByPrimaryAlias" | "findPrimaryAliasRecords"
    >;
    aliases: NamedEntityAliasIndex | undefined;
    mention: ExtractedMention;
  }): Effect.fn.Return<NamedEntityCandidate, unknown> {
    const candidates = yield* findOrCreateNamedEntityByPrimaryAlias({
      storage: params.storage,
      aliases: params.aliases,
      canonicalName: params.mention.canonicalNameGuess,
      kind: params.mention.kind,
      extractionCertainty: params.mention.extractionCertainty,
    });
    const candidate = candidates[0];
    if (!candidate) {
      return yield* Effect.fail(
        new Error("Named entity find-or-create returned no entity"),
      );
    }
    return candidate;
  },
);

/** Stores the names in the mention that differ from the name of the entity. */
export const upsertMentionAliases = Effect.fnUntraced(function* ({
  storage,
  aliases,
  mention,
  entity,
}: {
  storage: Pick<NamedEntitiesStorageInterface, "upsertAlias">;
  aliases: NamedEntityAliasIndex | undefined;
  mention: ExtractedMention;
  entity: NamedEntityCandidate;
}): Effect.fn.Return<void, unknown> {
  if (
    normalizeNamedEntityText(mention.mentionText) !==
    normalizeNamedEntityText(entity.canonicalName)
  ) {
    yield* upsertNamedEntityAlias({
      storage,
      aliases,
      namedEntityId: entity.id,
      alias: mention.mentionText,
      extractionCertainty: mention.extractionCertainty,
    });
  }
  if (
    normalizeNamedEntityText(mention.canonicalNameGuess) !==
      normalizeNamedEntityText(mention.mentionText) &&
    normalizeNamedEntityText(mention.canonicalNameGuess) !==
      normalizeNamedEntityText(entity.canonicalName)
  ) {
    yield* upsertNamedEntityAlias({
      storage,
      aliases,
      namedEntityId: entity.id,
      alias: mention.canonicalNameGuess,
      extractionCertainty: mention.extractionCertainty,
    });
  }
});

const upsertNamedEntityAlias = Effect.fnUntraced(function* (params: {
  storage: Pick<NamedEntitiesStorageInterface, "upsertAlias">;
  aliases: NamedEntityAliasIndex | undefined;
  namedEntityId: string;
  alias: string;
  extractionCertainty: NamedEntityExtractionCertainty;
  isPrimary?: boolean;
}): Effect.fn.Return<void, unknown> {
  const normalizedAlias = normalizeNamedEntityText(params.alias);
  if (normalizedAlias.length === 0) {
    return;
  }

  const record = yield* attempt(() =>
    params.storage.upsertAlias({
      namedEntityId: params.namedEntityId,
      alias: params.alias,
      normalizedAlias,
      extractionCertainty: params.extractionCertainty,
      isPrimary: params.isPrimary ?? false,
    }),
  );
  if (params.aliases && record) {
    yield* params.aliases.upsertAliases([record]);
  }
}, Effect.uninterruptible);
