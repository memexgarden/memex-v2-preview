import { Effect } from "effect";
import type {
  NamedEntityQueryMention,
  NamedEntityKind,
} from "@app/common/features/named-entities/types";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type { SearchAnchorGroup } from "@app/common/features/search/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getEnv } from "../../core/utils/env";
import {
  resolveQueryNamedEntities,
  type QueryNamedEntityResolutionResult,
} from "../logic/query-named-entity-resolution-logic";
import { hasJevKeyEffect } from "./has-jev-key";
import { getRequestScopedPageInteractionsStorage } from "./search-retrieval-access";
import { NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID } from "@app/common/features/feature-flags/types";
import { FeatureFlagAccessError } from "../../feature-flags/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { SearchContentInput } from "../logic/types";

export async function resolveNamedEntitySearchAccess(
  input: SearchContentInput,
  deps: FunctionHandlerDeps,
  userId: string,
): Promise<boolean> {
  const enabled = await deps.searchRuntimeWorkflow.isFeatureEnabledForUser(
    { storage: { user: deps.storage.user } },
    userId,
    NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
  );
  deps.request?.signal?.throwIfAborted();
  if (!enabled && input.namedEntityIds?.length) {
    throw new FeatureFlagAccessError(NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID);
  }
  return enabled;
}

/**
 * Finds the saved people, places and things that the words of a query name,
 * among the items that pass the filters of the request.
 */
export function resolveQueryNamedEntitiesEffect(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  queryText: string;
  filters: PreparedSearchRequest["searchParams"]["filters"];
  mentions?: NamedEntityQueryMention[];
  anchorGroups?: SearchAnchorGroup[];
  allowModelResolution: boolean;
}): Effect.Effect<QueryNamedEntityResolutionResult, unknown> {
  const { deps, userId, queryText, filters } = params;
  return Effect.gen(function* () {
    const namedEntityLookupTimings: {
      scopeMs?: number;
      aliasLookupMs?: number;
      contextLookupMs?: number;
      mentionCount?: number;
      permittedEntityCount?: number;
      aliasMatchCount?: number;
    } = {};
    const allowModelResolution =
      params.allowModelResolution && (yield* hasJevKeyEffect(deps));
    const findCandidates = (
      mentions: NamedEntityQueryMention[],
      signal: AbortSignal,
    ) =>
      Effect.gen(function* () {
        const qdrantNamedEntities = deps.storage.namedEntitiesQdrant;
        if (!qdrantNamedEntities) {
          return yield* Effect.fail(
            new Error(
              "Qdrant named-entity search is required but QDRANT_URL is not configured",
            ),
          );
        }
        const pageInteractions = yield* Effect.try({
          try: () => getRequestScopedPageInteractionsStorage(deps, signal),
          catch: (error) => error,
        });
        const scopeStartedAt = Date.now();
        const permittedEntityIds = yield* Effect.tryPromise({
          try: () =>
            pageInteractions.getScopedNamedEntityIds({ userId, filters }),
          catch: (error) => error,
        });
        namedEntityLookupTimings.scopeMs = Date.now() - scopeStartedAt;
        namedEntityLookupTimings.mentionCount = mentions.length;
        namedEntityLookupTimings.permittedEntityCount =
          permittedEntityIds.length;
        if (permittedEntityIds.length === 0) {
          return [];
        }
        const aliasLookupStartedAt = Date.now();
        const matched = yield* Effect.tryPromise({
          try: () =>
            qdrantNamedEntities.matchQueryMentions(
              { mentions, permittedEntityIds },
              { signal },
            ),
          catch: (error) => error,
        });
        namedEntityLookupTimings.aliasLookupMs =
          Date.now() - aliasLookupStartedAt;
        namedEntityLookupTimings.aliasMatchCount = matched.length;
        if (matched.length === 0) {
          return [];
        }
        const contextLookupStartedAt = Date.now();
        const candidates = yield* Effect.tryPromise({
          try: () =>
            pageInteractions.getNamedEntityQueryCandidates({
              userId,
              filters,
              candidates: matched.map((item) => ({
                key: item.mentionKey,
                named_entity_id: item.namedEntityId,
                matched_alias: item.matchedAlias,
                match_method: item.matchMethod,
                similarity: item.similarity,
              })),
            }),
          catch: (error) => error,
        });
        namedEntityLookupTimings.contextLookupMs =
          Date.now() - contextLookupStartedAt;
        return candidates.map((candidate) => ({
          mentionKey: candidate.mention_key,
          namedEntityId: candidate.named_entity_id,
          canonicalName: candidate.canonical_name,
          kind: candidate.kind as NamedEntityKind,
          matchedAlias: candidate.matched_alias,
          matchMethod: candidate.match_method as "exact" | "prefix" | "fuzzy",
          similarity: candidate.similarity,
          description: candidate.context,
        }));
      });
    const entityResolution = yield* Effect.tryPromise({
      try: (signal) =>
        resolveQueryNamedEntities(
          {
            findCandidates: (mentions) =>
              runBoundaryEffect(findCandidates(mentions, signal), { signal }),
            resolveAmbiguities: (ambiguities) =>
              deps.searchWorkflow.resolveNamedEntityAmbiguityJev({
                input: ambiguities,
                billingContext:
                  deps.aiBillingWorkflow.getRequestUserActionBillingContext({
                    request: deps.request,
                    userId,
                  }),
                signal,
              }),
          },
          {
            query: queryText,
            mentions: params.mentions,
            allowModelResolution,
            anchorGroups: params.anchorGroups,
          },
        ),
      catch: (error) => error,
    });
    if (
      namedEntityLookupTimings.scopeMs != null &&
      (getEnv("NODE_ENV") !== "test" || getEnv("SEARCH_TIMING_LOGS") === "true")
    ) {
      deps.services.logger.warn("search.named-entity-retrieval", {
        totalMs: entityResolution.durationMs,
        ...namedEntityLookupTimings,
      });
    }
    return entityResolution;
  });
}
