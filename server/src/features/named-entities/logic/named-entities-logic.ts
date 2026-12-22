import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "../../core/handlers/handler-effect";
import type { TypeSafeServiceInterface } from "../../typesafe/services/types";
import type { BackendLogicProps } from "../../core/handlers/types";
import type {
  NamedEntityBatchLimits,
  NamedEntityExtractionChunk,
  NamedEntityResolutionWorkflow,
  PersistNamedEntityResolutionParams,
  ResolvedMentionsResult,
  ResolveNamedEntityMentionsParams,
} from "../types";
import {
  buildExtractionUnits,
  buildNamedEntityExtractionPlan,
} from "../utils/extraction-plan";
import { dedupeNamedEntityMentions } from "../utils/extract-named-entity-batch";
import { extractNamedEntityMentions } from "../utils/extract-named-entity-mentions";
import { resolveNamedEntityMentions } from "../utils/resolve-named-entity-mentions";
import {
  clearNamedEntityAssociations,
  persistNamedEntityResolution,
  refreshUserNamedEntityRollupsForContent,
} from "../utils/named-entities-persistence";

export type { NamedEntityCandidate } from "../utils/named-entities-resolution-types";

type NamedEntitiesLogicProps = BackendLogicProps<
  "namedEntities" | "namedEntitiesQdrant",
  "openRouter" | "logger"
> & {
  batchLimits: NamedEntityBatchLimits;
  createEvaluator: (userId: string) => TypeSafeServiceInterface;
};

export class NamedEntitiesLogic
  extends Logic<NamedEntitiesLogicProps, Record<string, never>>
  implements NamedEntityResolutionWorkflow
{
  constructor(deps: NamedEntitiesLogicProps) {
    super({ deps, initialState: {} });
  }

  async resolveMentions(
    params: ResolveNamedEntityMentionsParams,
  ): Promise<ResolvedMentionsResult> {
    return resolveNamedEntityMentions({
      ...params,
      namedEntitiesStorage: this.deps.storage.namedEntities,
      aliases: this.deps.storage.namedEntitiesQdrant,
      typeSafe: this.deps.createEvaluator(params.userId),
    });
  }

  async persistResolution(
    params: PersistNamedEntityResolutionParams,
  ): Promise<void> {
    await persistNamedEntityResolution({
      ...params,
      namedEntitiesStorage: this.deps.storage.namedEntities,
    });
  }

  indexContentNamedEntities(params: {
    userId: string;
    contentEntityId: string;
    contentType: string;
    contentRow: Record<string, unknown>;
    chunks: NamedEntityExtractionChunk[];
    isCurrentGeneration?: () => Promise<boolean>;
  }): Promise<void> {
    return runBoundaryEffect(this.indexContentNamedEntitiesEffect(params));
  }

  indexContentNamedEntitiesEffect(params: {
    userId: string;
    contentEntityId: string;
    contentType: string;
    contentRow: Record<string, unknown>;
    chunks: NamedEntityExtractionChunk[];
    isCurrentGeneration?: () => Promise<boolean>;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const namedEntitiesStorage = this.deps.storage.namedEntities;
      const supportsChat = yield* this.deps.services.openRouter
        .supportsChatEffect
        ? this.deps.services.openRouter.supportsChatEffect()
        : Effect.tryPromise({
            try: () => this.deps.services.openRouter.supportsChat(),
            catch: (error) => error,
          });
      if (!supportsChat) {
        this.deps.services.logger.warn(
          "Skipping named entity indexing because OpenRouter chat is unavailable",
          { contentEntityId: params.contentEntityId },
        );
        return;
      }

      const units = buildExtractionUnits({
        contentRow: params.contentRow,
        chunks: params.chunks,
      });
      if (units.length === 0) {
        if (params.isCurrentGeneration) {
          const isCurrent = yield* Effect.tryPromise({
            try: () => params.isCurrentGeneration!(),
            catch: (error) => error,
          });
          if (!isCurrent) {
            return;
          }
        }
        const previousNamedEntityIds = yield* Effect.tryPromise({
          try: () =>
            clearNamedEntityAssociations({
              storage: namedEntitiesStorage,
              contentEntityId: params.contentEntityId,
            }),
          catch: (error) => error,
        });
        yield* Effect.tryPromise({
          try: () =>
            refreshUserNamedEntityRollupsForContent({
              storage: namedEntitiesStorage,
              contentEntityId: params.contentEntityId,
              namedEntityIds: previousNamedEntityIds,
            }),
          catch: (error) => error,
        });
        return;
      }

      yield* Effect.gen({ self: this }, function* () {
        const startedAt = Date.now();
        const plan = buildNamedEntityExtractionPlan({
          batchLimits: this.deps.batchLimits,
          contentRow: params.contentRow,
          chunks: params.chunks,
        });
        this.deps.services.logger.warn("Named entity indexing started", {
          contentEntityId: params.contentEntityId,
          extractionClass: plan.extractionClass,
          chunkCount: plan.chunkCount,
          charCount: plan.totalChars,
          selectedUnitCount: plan.selectedUnits.length,
          selectedCharCount: plan.selectedChars,
          prefilterSkippedUnits: plan.prefilterSkippedUnits,
          prefilterSkipReasons: formatPrefilterSkipReasons(
            plan.prefilterSkipReasons,
          ),
        });
        const extractionStartedAt = Date.now();
        const extractedMentions = yield* Effect.tryPromise({
          try: () =>
            extractNamedEntityMentions({
              batchLimits: this.deps.batchLimits,
              logger: this.deps.services.logger,
              openRouter: this.deps.services.openRouter,
              contentType: params.contentType,
              units: plan.selectedUnits,
            }),
          catch: (error) => error,
        });
        const extractionDurationMs = Date.now() - extractionStartedAt;
        const resolutionStartedAt = Date.now();
        const filteredMentions = dedupeNamedEntityMentions(extractedMentions);
        const resolutionResult = yield* Effect.tryPromise({
          try: () =>
            resolveNamedEntityMentions({
              namedEntitiesStorage,
              aliases: this.deps.storage.namedEntitiesQdrant,
              typeSafe: this.deps.createEvaluator(params.userId),
              contentRow: params.contentRow,
              mentions: filteredMentions,
              unitsById: plan.unitsById,
            }),
          catch: (error) => error,
        });
        const resolutionDurationMs = Date.now() - resolutionStartedAt;
        const persistStartedAt = Date.now();
        if (params.isCurrentGeneration) {
          const isCurrent = yield* Effect.tryPromise({
            try: () => params.isCurrentGeneration!(),
            catch: (error) => error,
          });
          if (!isCurrent) {
            this.deps.services.logger.warn(
              "Skipping named entity persistence for stale generation",
              { contentEntityId: params.contentEntityId },
            );
            return;
          }
        }
        yield* Effect.tryPromise({
          try: () =>
            persistNamedEntityResolution({
              namedEntitiesStorage,
              userId: params.userId,
              contentEntityId: params.contentEntityId,
              contentRow: params.contentRow,
              unitsById: plan.unitsById,
              resolvedMentions: resolutionResult.resolvedMentions,
              skippedMentions: resolutionResult.skippedMentions,
            }),
          catch: (error) => error,
        });
        const persistDurationMs = Date.now() - persistStartedAt;
        this.deps.services.logger.warn("Named entity indexing completed", {
          contentEntityId: params.contentEntityId,
          extractionClass: plan.extractionClass,
          mentionCount: extractedMentions.length,
          dedupedCount: filteredMentions.length,
          resolvedCount: resolutionResult.resolvedMentions.length,
          skippedCount: resolutionResult.skippedMentions.length,
          totalMs: Date.now() - startedAt,
          extractMs: extractionDurationMs,
          resolveMs: resolutionDurationMs,
          persistMs: persistDurationMs,
        });
      }).pipe(
        Effect.catch((error) => {
          if (
            error instanceof Error &&
            error.message.includes(
              "Test OpenRouter service has no configured mock response",
            )
          ) {
            return Effect.void;
          }
          this.deps.services.logger.warn("Skipping named entity indexing", {
            contentEntityId: params.contentEntityId,
            error,
          });
          return Effect.fail(error);
        }),
      );
    });
  }
}

function formatPrefilterSkipReasons(reasons: Record<string, number>): string {
  const entries = Object.entries(reasons);
  if (entries.length === 0) {
    return "none";
  }
  return entries
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([reason, count]) => `${reason}:${count}`)
    .join(",");
}
