import { Effect } from "effect";
import type {
  ExtractedMention,
  ExtractionUnit,
  ResolvedMention,
  ResolvedMentionsResult,
  SkippedMention,
} from "../types";
import {
  buildResolverContext,
  resolveAmbiguousCandidateWithCache,
  resolvePreloadedAmbiguousCandidates,
  type NamedEntityEvaluator,
} from "./ambiguous-candidate-resolution";
import type {
  AmbiguousCandidateResolution,
  NamedEntityCandidate,
} from "./named-entities-resolution-types";
import {
  addRuntimeCandidateAliases,
  findOrCreateNamedEntityByPrimaryAlias,
  findOrCreateSingleNamedEntityByPrimaryAlias,
  getCandidatesForMention,
  loadCandidatesForMentions,
  upsertMentionAliases,
} from "./named-entity-candidates";
import type {
  NamedEntitiesStorageInterface,
  QdrantNamedEntitiesStorageInterface,
} from "../storage/types";

/** A stop ends the running question and asks no other, and creates no entity. */
export const resolveNamedEntityMentions = Effect.fnUntraced(function* (params: {
  namedEntitiesStorage: Pick<
    NamedEntitiesStorageInterface,
    | "findCandidatesByAliases"
    | "findOrCreateByPrimaryAlias"
    | "findPrimaryAliasRecords"
    | "upsertAlias"
  >;
  aliases:
    Pick<QdrantNamedEntitiesStorageInterface, "upsertAliases"> | undefined;
  typeSafe: NamedEntityEvaluator;
  contentRow: Record<string, unknown>;
  mentions: ExtractedMention[];
  unitsById: Map<string, ExtractionUnit>;
}): Effect.fn.Return<ResolvedMentionsResult, unknown> {
  const { namedEntitiesStorage } = params;
  if (params.mentions.length === 0) {
    return {
      resolvedMentions: [],
      skippedMentions: [],
    };
  }

  const { aliases } = params;
  const candidatesByMentionKey = yield* loadCandidatesForMentions({
    storage: namedEntitiesStorage,
    mentions: params.mentions,
  });
  const preloadedAmbiguousResolutions =
    yield* resolvePreloadedAmbiguousCandidates({
      typeSafe: params.typeSafe,
      contentRow: params.contentRow,
      mentions: params.mentions,
      unitsById: params.unitsById,
      candidatesByMentionKey,
    });
  const resolvedMentions: ResolvedMention[] = [];
  const skippedMentions: SkippedMention[] = [];
  const runtimeCandidatesByLookup = new Map<string, NamedEntityCandidate[]>();
  const resolverDecisionCache = new Map<string, AmbiguousCandidateResolution>();

  for (const mention of params.mentions) {
    const candidates = getCandidatesForMention({
      mention,
      candidatesByMentionKey,
      runtimeCandidatesByLookup,
    });
    const sameKindCandidates = candidates.filter(
      (candidate) => candidate.kind === mention.kind,
    );

    let entity: NamedEntityCandidate | null = null;

    if (candidates.length === 1 && sameKindCandidates.length === 1) {
      entity = candidates[0];
    }

    if (!entity && candidates.length > 0) {
      const resolution = yield* resolveAmbiguousCandidateWithCache({
        typeSafe: params.typeSafe,
        mention,
        context: buildResolverContext({
          contentRow: params.contentRow,
          unit: params.unitsById.get(mention.unitId),
          mention,
        }),
        candidates,
        preloadedAmbiguousResolutions,
        resolverDecisionCache,
      });
      if (resolution.action === "skip") {
        skippedMentions.push({
          ...mention,
          skipReason: resolution.skipReason,
          candidateNamedEntityIds: resolution.candidateNamedEntityIds,
          resolverRationale: resolution.rationale,
        });
        continue;
      }
      if (resolution.action === "use_existing") {
        entity = resolution.candidate;
      } else {
        entity = yield* findOrCreateSingleNamedEntityByPrimaryAlias({
          storage: namedEntitiesStorage,
          aliases,
          mention,
        });
      }
    }

    if (!entity) {
      const primaryAliasCandidates =
        yield* findOrCreateNamedEntityByPrimaryAlias({
          storage: namedEntitiesStorage,
          aliases,
          canonicalName: mention.canonicalNameGuess,
          kind: mention.kind,
          extractionCertainty: mention.extractionCertainty,
        });
      if (primaryAliasCandidates.length === 1) {
        entity = primaryAliasCandidates[0];
      } else if (primaryAliasCandidates.length > 1) {
        const resolution = yield* resolveAmbiguousCandidateWithCache({
          typeSafe: params.typeSafe,
          mention,
          context: buildResolverContext({
            contentRow: params.contentRow,
            unit: params.unitsById.get(mention.unitId),
            mention,
          }),
          candidates: primaryAliasCandidates,
          preloadedAmbiguousResolutions,
          resolverDecisionCache,
        });
        if (resolution.action === "skip") {
          skippedMentions.push({
            ...mention,
            skipReason: resolution.skipReason,
            candidateNamedEntityIds: resolution.candidateNamedEntityIds,
            resolverRationale: resolution.rationale,
          });
          continue;
        }
        if (resolution.action === "use_existing") {
          entity = resolution.candidate;
        } else {
          entity = yield* findOrCreateSingleNamedEntityByPrimaryAlias({
            storage: namedEntitiesStorage,
            aliases,
            mention,
          });
        }
      }
    }

    if (!entity) {
      return yield* Effect.fail(
        new Error("Named entity resolution produced no entity"),
      );
    }

    addRuntimeCandidateAliases({
      runtimeCandidatesByLookup,
      candidate: entity,
      aliases: [
        mention.mentionText,
        mention.canonicalNameGuess,
        entity.canonicalName,
      ],
    });

    yield* upsertMentionAliases({
      storage: namedEntitiesStorage,
      aliases,
      mention,
      entity,
    });

    resolvedMentions.push({
      ...mention,
      namedEntityId: entity.id,
      canonicalName: entity.canonicalName,
    });
  }

  return {
    resolvedMentions,
    skippedMentions,
  };
});
