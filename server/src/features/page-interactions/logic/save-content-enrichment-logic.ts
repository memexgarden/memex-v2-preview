import { Effect, Schedule } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  EnrichContentInput,
  EnrichContentOutput,
} from "@app/common/features/cloud-functions/services/types";
import type {
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { hydrateUnloadedTranscripts } from "../../core/utils/hydrate-content-entity-bodies";
import { getContentEntityById } from "../utils/get-content-entity-by-id";
import { getPreferredNumber } from "../utils/get-preferred-number";
import { getPreferredString } from "../utils/get-preferred-string";
import type {
  EnrichContentInvocation,
  SaveContentEnrichmentInput,
} from "../types";
import { resolveMediaRangeTextFromYoutubeEntity } from "../utils/media-range-selector-text";

import { waitForContentEntityVisibility } from "../utils/wait-for-content-entity-visibility";

type RecoverableEnrichContentOutput = EnrichContentOutput & {
  recoverableError?: {
    stage: string;
    message: string;
  };
};

function getRecoverableEnrichmentError(
  result: EnrichContentOutput,
): RecoverableEnrichContentOutput["recoverableError"] | null {
  const recoverableError = (result as RecoverableEnrichContentOutput)
    .recoverableError;
  if (
    !recoverableError ||
    typeof recoverableError !== "object" ||
    typeof recoverableError.message !== "string" ||
    recoverableError.message.trim().length === 0
  ) {
    return null;
  }

  return {
    stage:
      typeof recoverableError.stage === "string" &&
      recoverableError.stage.trim().length > 0
        ? recoverableError.stage
        : "enrichment",
    message: recoverableError.message.trim(),
  };
}

type SaveContentEnrichmentDeps = {
  logger: FunctionHandlerDeps["services"]["logger"];
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "contentBodies" | "pageInteractions"
  >;
  markStageRunning: (input: { requestId?: string }) => Promise<void>;
  markStageCompleted: (input: {
    requestId?: string;
    contentEntityId: string;
    contentType: string;
    resultPatch: Record<string, unknown>;
    preserveCurrentStage: boolean;
  }) => Promise<void>;
  markStageFailedAndContinue: (input: {
    requestId?: string;
    error: Error;
    resultPatch: Record<string, unknown>;
  }) => Promise<void>;
  patchResult: (input: {
    requestId: string;
    resultPatch: Record<string, unknown>;
  }) => Promise<void>;
  failCurrentStage: (input: {
    requestId?: string;
    error: unknown;
  }) => Promise<void>;
  /** An indexing run that failed as a part of the enrichment call. */
  hasFailedIndexing: (requestId: string) => Promise<boolean>;
  isPendingError: (error: unknown) => boolean;
  needsRequiredMediaEnrichment: (
    entity: Partial<ContentEntity>,
    options?: { allowUnavailableTranscripts?: boolean },
  ) => boolean;
};

export class SaveContentEnrichmentLogic extends Logic<
  SaveContentEnrichmentDeps,
  Record<string, never>
> {
  constructor(deps: SaveContentEnrichmentDeps) {
    super({ deps, initialState: {} });
  }

  invokeEnrichContentFunction(
    params: SaveContentEnrichmentInput & {
      invokeEnrichment: EnrichContentInvocation;
    },
  ): Promise<EnrichContentOutput | null> {
    return runBoundaryEffect(this.enrichEffect(params));
  }

  /**
   * Starts the enrichment stage, enriches, then records the result. Each step
   * has its own attempts: enrichment costs credits, so neither a result that
   * was not recorded nor a failed indexing run may enrich again.
   */
  private enrichEffect(
    params: SaveContentEnrichmentInput & {
      invokeEnrichment: EnrichContentInvocation;
    },
  ): Effect.Effect<EnrichContentOutput | null, unknown> {
    const maxAttempts = Math.max(
      1,
      Math.floor(params.maxAttempts ?? (params.reason === "insert" ? 3 : 1)),
    );
    const attempts = {
      times: maxAttempts - 1,
      schedule: Schedule.exponential("100 millis"),
    };

    return Effect.gen({ self: this }, function* () {
      yield* this.startStage(params).pipe(Effect.retry(attempts));
      const result = yield* this.enrich(params).pipe(
        Effect.retry({
          ...attempts,
          while: (error) => this.isEnrichmentFailure(params, error),
        }),
      );
      yield* this.recordResult(params, result).pipe(Effect.retry(attempts));
      return result;
    }).pipe(
      Effect.catch((error) => this.handleFailure(params, error, maxAttempts)),
      // An accepted save reaches a recorded state.
      Effect.uninterruptible,
    );
  }

  private startStage(
    params: SaveContentEnrichmentInput,
  ): Effect.Effect<void, unknown> {
    return attempt(() =>
      waitForContentEntityVisibility({
        deps: this.deps,
        contentEntityId: params.contentEntityId,
      }),
    ).pipe(
      Effect.andThen(
        attempt(() =>
          this.deps.markStageRunning({ requestId: params.processingRequestId }),
        ),
      ),
    );
  }

  private enrich(
    params: SaveContentEnrichmentInput & {
      invokeEnrichment: EnrichContentInvocation;
    },
  ): Effect.Effect<EnrichContentOutput, unknown> {
    const payload: EnrichContentInput = {
      entity_id: params.contentEntityId,
      type: params.contentType,
      reason: params.reason,
      waitForEnrichment: params.waitForEnrichment,
      waitForIndexing: params.waitForIndexing,
      deferIndexing: params.deferIndexing,
      skipMediaTranscription: params.skipMediaTranscription,
      skipBilling: params.skipBilling,
      provider: params.provider,
      processingRequestId: params.processingRequestId,
      takeId: params.takeId,
    };
    return attempt(async () => params.invokeEnrichment(payload)).pipe(
      Effect.flatMap((result) =>
        result
          ? Effect.succeed(result)
          : Effect.fail(
              new Error(
                `enrich-content invocation returned no result for content entity ${params.contentEntityId}`,
              ),
            ),
      ),
    );
  }

  /** The enrichment call can also wait for the indexing after it. */
  private isEnrichmentFailure(
    params: SaveContentEnrichmentInput,
    error: unknown,
  ): Effect.Effect<boolean> {
    const { processingRequestId, waitForIndexing } = params;
    if (this.deps.isPendingError(error)) return Effect.succeed(false);
    if (!waitForIndexing || !processingRequestId) return Effect.succeed(true);
    return attempt(() => this.deps.hasFailedIndexing(processingRequestId)).pipe(
      Effect.map((hasFailedIndexing) => !hasFailedIndexing),
      // Without an answer, one more paid attempt is the worse risk.
      Effect.orElseSucceed(() => false),
    );
  }

  private recordResult(
    params: SaveContentEnrichmentInput,
    result: EnrichContentOutput,
  ): Effect.Effect<void, unknown> {
    const requestId = params.processingRequestId;
    const recoverableError = getRecoverableEnrichmentError(result);
    const resultPatch = {
      enrichment: recoverableError
        ? {
            success: false,
            updated: result.updated,
            message: recoverableError.message,
            failedStage: recoverableError.stage,
            recoverable: true,
          }
        : {
            success: result.success,
            updated: result.updated,
            message: result.message,
          },
    };
    if (recoverableError) {
      return attempt(() =>
        this.deps.markStageFailedAndContinue({
          requestId,
          error: new Error(recoverableError.message),
          resultPatch,
        }),
      );
    }
    if (params.deferProcessingStageCompletion) {
      return requestId
        ? attempt(() => this.deps.patchResult({ requestId, resultPatch }))
        : Effect.void;
    }
    return attempt(() =>
      this.deps.markStageCompleted({
        requestId,
        contentEntityId: params.contentEntityId,
        contentType: params.contentType,
        resultPatch,
        preserveCurrentStage: params.waitForIndexing === true,
      }),
    );
  }

  private handleFailure(
    params: SaveContentEnrichmentInput,
    error: unknown,
    maxAttempts: number,
  ): Effect.Effect<null, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!this.deps.isPendingError(error)) {
        yield* attempt(() =>
          this.deps.failCurrentStage({
            requestId: params.processingRequestId,
            error,
          }),
        );
      }
      if (!params.bestEffort) {
        return yield* Effect.fail(
          error ??
            new Error(
              `enrich-content invocation failed for content entity ${params.contentEntityId}`,
            ),
        );
      }
      this.deps.logger.warn("enrich-content invocation failed", {
        contentEntityId: params.contentEntityId,
        contentType: params.contentType,
        reason: params.reason,
        maxAttempts,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    });
  }

  async ensureContentEntityRequiredEnrichment(params: {
    invokeEnrichment: EnrichContentInvocation;
    entity: ContentEntity;
    allowUnavailableTranscripts?: boolean;
  }): Promise<ContentEntity> {
    const readinessOptions = {
      allowUnavailableTranscripts: params.allowUnavailableTranscripts,
    };
    if (
      !this.deps.needsRequiredMediaEnrichment(params.entity, readinessOptions)
    ) {
      return params.entity;
    }

    const contentEntityId =
      ("contentEntityId" in params.entity &&
        typeof params.entity.contentEntityId === "string" &&
        params.entity.contentEntityId.trim().length > 0 &&
        params.entity.contentEntityId) ||
      params.entity.id;

    const enrichResult = await this.invokeEnrichContentFunction({
      invokeEnrichment: params.invokeEnrichment,
      contentEntityId,
      contentType: params.entity.type,
      reason: "update",
      waitForEnrichment: true,
    });

    if (!enrichResult?.entity) {
      throw new Error(
        `Failed to resolve required enrichment for content entity ${contentEntityId}`,
      );
    }

    // The enriched media replaces the loaded media, so its stored
    // transcripts are loaded too.
    const enrichedEntity = {
      ...params.entity,
      ...(await hydrateUnloadedTranscripts(
        this.deps.storage.contentBodies,
        enrichResult.entity,
      )),
      id: params.entity.id,
      ...("contentEntityId" in params.entity ? { contentEntityId } : {}),
    } as ContentEntity;

    if (
      this.deps.needsRequiredMediaEnrichment(enrichedEntity, readinessOptions)
    ) {
      throw new Error(
        `Required image or video analysis is incomplete for content entity ${contentEntityId}`,
      );
    }

    return enrichedEntity;
  }

  async hydrateMediaRangeSelectorForSave(params: {
    invokeEnrichment: EnrichContentInvocation;
    userId: string;
    selector: Partial<SelectorEntity> & {
      type: "selector";
      selector_type: "media_range";
    };
  }): Promise<Partial<SelectorEntity>> {
    const startTime = getPreferredNumber(params.selector.start_time) ?? null;
    const endTime = getPreferredNumber(params.selector.end_time) ?? null;
    const existingText = getPreferredString(params.selector.text);

    const targetEntity =
      typeof params.selector.target_id === "string"
        ? await getContentEntityById({
            deps: this.deps,
            userId: params.userId,
            contentEntityId: params.selector.target_id,
          })
        : null;
    const hydratedTargetEntity =
      (targetEntity?.type === "youtube" ||
        targetEntity?.type === "youtubeShorts") &&
      existingText == null &&
      this.deps.needsRequiredMediaEnrichment(targetEntity)
        ? await this.ensureContentEntityRequiredEnrichment({
            invokeEnrichment: params.invokeEnrichment,
            entity: targetEntity,
          })
        : targetEntity;
    const transcriptText =
      hydratedTargetEntity?.type === "youtube" ||
      hydratedTargetEntity?.type === "youtubeShorts"
        ? resolveMediaRangeTextFromYoutubeEntity({
            entity: {
              ...hydratedTargetEntity,
              ...(await this.deps.storage.contentBodies.hydrateBodies(
                { media: hydratedTargetEntity.media },
                { transcripts: true },
              )),
            },
            startTime,
            endTime,
          })
        : null;
    const nextText = transcriptText ?? existingText;

    return nextText != null
      ? {
          ...params.selector,
          text: nextText,
        }
      : params.selector;
  }
}
