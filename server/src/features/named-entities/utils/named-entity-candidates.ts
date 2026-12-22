import { normalizeNamedEntityText } from "@app/common/features/named-entities/types";
import type { NamedEntitiesStorageInterface } from "../storage/named-entities-storage";
import type { ExtractedMention } from "../types";
import type { NamedEntityCandidate } from "./named-entities-resolution-types";

export async function loadCandidatesForMentions(params: {
  storage: Pick<NamedEntitiesStorageInterface, "findCandidatesByAliases">;
  mentions: ExtractedMention[];
}): Promise<Map<string, NamedEntityCandidate[]>> {
  const lookupValues = Array.from(
    new Set(
      params.mentions.flatMap((mention) => [
        normalizeNamedEntityText(mention.mentionText),
        normalizeNamedEntityText(mention.canonicalNameGuess),
      ]),
    ),
  ).filter((value) => value.length > 0);
  const candidatesByLookup =
    await params.storage.findCandidatesByAliases(lookupValues);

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
}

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
