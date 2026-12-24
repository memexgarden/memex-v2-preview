import { Effect, Result } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import { needsRequiredMediaEnrichment } from "../../core/utils/required-media-ready";
import type { AutoTaggingAiEvaluation } from "../types";

export type RunAutoTaggingResult = {
  appliedTagIds: string[];
  aiEvaluations?: AutoTaggingAiEvaluation[];
  skippedAiReason?: string;
  skippedReason?: string;
  errorMessage?: string;
};

function isSelectorContentType(contentType?: string | null): boolean {
  return contentType === "selector";
}

type RunAutoTaggingParams = {
  deps: FunctionHandlerDeps;
  userId: string | null | undefined;
  contentEntityId: string;
  contentType?: string | null;
  processingRequestId?: string;
  ruleIds?: string[];
  stageAlreadyRunning?: boolean;
};

/** A step without a signal: a write that has started is not cancelled. */
function step<A>(run: () => Promise<A>): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: run, catch: (error) => error });
}

function resolveContentType(
  params: RunAutoTaggingParams,
): Effect.Effect<string | null, unknown> {
  const { contentType, contentEntityId } = params;
  return contentType != null
    ? Effect.succeed(contentType)
    : step(() =>
        params.deps.storage.autoTagging.getContentType(contentEntityId),
      );
}

function markAutoTaggingSkipped(
  { deps, processingRequestId }: RunAutoTaggingParams,
  reason: string,
  options: { completeOverall?: boolean } = {},
): Effect.Effect<RunAutoTaggingResult, unknown> {
  return step(() =>
    deps.contentProcessingWorkflow.markContentProcessingStageSkipped({
      deps,
      requestId: processingRequestId,
      stage: "auto_tagging",
      ...options,
      resultPatch: { autoTagging: { skipped: true, reason } },
    }),
  ).pipe(Effect.as({ appliedTagIds: [], skippedReason: reason }));
}

function claimAutoTaggingRequest(params: {
  deps: FunctionHandlerDeps;
  requestId: string;
}): Effect.Effect<boolean, unknown> {
  const { deps, requestId } = params;
  const { contentProcessing } = deps.storage;
  return Effect.gen(function* () {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const request = yield* step(() =>
        contentProcessing.loadRequest(requestId),
      );
      if (
        !request ||
        request.fetch_status !== "completed" ||
        request.auto_tagging_status !== "pending"
      ) {
        return false;
      }
      const claimed = yield* step(() =>
        contentProcessing.updateRequestIfUnchanged({
          requestId,
          updatedAt: request.updated_at,
          patch: {
            auto_tagging_status: "running",
            auto_tagging_attempts: (request.auto_tagging_attempts ?? 0) + 1,
            auto_tagging_started_at: new Date().toISOString(),
            auto_tagging_error: null,
            auto_tagging_finished_at: null,
          },
        }),
      );
      if (claimed) {
        yield* step(() =>
          deps.contentProcessingWorkflow.reconcileContentProcessingRequest({
            deps,
            requestId,
          }),
        );
        return true;
      }
    }
    return yield* Effect.fail(
      new Error(
        `Could not claim auto-tagging request ${requestId} after concurrent updates`,
      ),
    );
  });
}

function tagContentEntity(
  params: RunAutoTaggingParams,
  contentType: string | null,
): Effect.Effect<RunAutoTaggingResult, unknown> {
  const { deps, contentEntityId, processingRequestId } = params;
  const storage = deps.storage.autoTagging;
  return Effect.gen(function* () {
    if (isSelectorContentType(contentType)) {
      return yield* markAutoTaggingSkipped(params, "selector-content", {
        completeOverall: true,
      });
    }
    const userId = params.userId?.trim();
    if (!userId) {
      return yield* markAutoTaggingSkipped(params, "missing-user");
    }

    const [readableContentEntityId] =
      yield* storage.listReadableContentEntityIds({
        userId,
        contentEntityIds: [contentEntityId],
      });
    const entity = readableContentEntityId
      ? yield* storage.getContentEntityRow(readableContentEntityId)
      : null;
    if (!entity) {
      return yield* Effect.fail(
        new Error("Auto-tagging content could not be loaded"),
      );
    }
    if (
      needsRequiredMediaEnrichment({
        ...entity.metadata,
        type: entity.type,
      } as Partial<ContentEntity>)
    ) {
      if (processingRequestId && !params.stageAlreadyRunning) {
        const request = yield* step(() =>
          deps.storage.contentProcessing.loadRequest(processingRequestId),
        );
        if (
          request?.enrichment_status === "pending" ||
          request?.enrichment_status === "running"
        ) {
          return {
            appliedTagIds: [],
            skippedReason: "awaiting-required-enrichment",
          };
        }
        if (request && request.enrichment_status !== "failed") {
          // Nothing adds the media after this, so an open stage would stay open.
          return yield* markAutoTaggingSkipped(
            params,
            "required-media-unavailable",
          );
        }
      }
      return yield* Effect.fail(
        new Error("Auto-tagging requires completed media enrichment"),
      );
    }
    if (!params.stageAlreadyRunning && processingRequestId) {
      const claimed = yield* claimAutoTaggingRequest({
        deps,
        requestId: processingRequestId,
      });
      if (!claimed) {
        return { appliedTagIds: [], skippedReason: "already-dispatched" };
      }
    } else if (!params.stageAlreadyRunning) {
      yield* step(() =>
        deps.contentProcessingWorkflow.markContentProcessingStageRunning({
          deps,
          requestId: processingRequestId,
          stage: "auto_tagging",
        }),
      );
    }

    const autoTagging = yield* step(() =>
      deps.autoTaggingWorkflow.createLogic(deps),
    );
    const result = yield* autoTagging.applyAutoTagging({
      userId,
      contentEntityId,
      ruleIds: params.ruleIds,
    });

    yield* step(() =>
      deps.contentProcessingWorkflow.markContentProcessingStageCompleted({
        deps,
        requestId: processingRequestId,
        stage: "auto_tagging",
        contentEntityId,
        contentType,
        resultPatch: {
          autoTagging: {
            appliedTagIds: result.appliedTagIds,
            aiEvaluations: result.aiEvaluations,
            skippedAiReason: result.skippedAiReason,
          },
        },
      }),
    );

    return result;
  });
}

function recordAutoTaggingFailure(
  params: RunAutoTaggingParams,
  error: unknown,
): Effect.Effect<RunAutoTaggingResult, unknown> {
  const { deps, contentEntityId, processingRequestId } = params;
  const { backendSentry } = deps.services;
  const userId = params.userId?.trim();
  const extras = { contentEntityId, userId, processingRequestId };
  const failure = {
    deps,
    requestId: processingRequestId,
    stage: "auto_tagging" as const,
    error,
  };
  return Effect.gen(function* () {
    backendSentry?.captureException(error, {
      context: "auto-tagging:classification",
      extras,
    });
    console.warn("Auto-tagging failed without blocking save processing", {
      contentEntityId,
      userId,
      error,
    });

    yield* step(() =>
      deps.contentProcessingWorkflow.recordAiConnectionUnavailable(failure),
    ).pipe(
      Effect.catch((recordError) =>
        Effect.sync(() =>
          backendSentry?.captureException(recordError, {
            context: "auto-tagging:record-ai-connection-unavailable",
            extras,
          }),
        ),
      ),
    );
    yield* step(() =>
      deps.contentProcessingWorkflow.markContentProcessingStageFailed(failure),
    ).pipe(
      Effect.catch((markError) =>
        Effect.gen(function* () {
          yield* step(() =>
            captureBackendSentryException(markError, {
              context: "auto-tagging:record-processing-failure",
              extras,
            }),
          );
          return yield* Effect.fail(
            new Error("Could not record auto-tagging processing failure", {
              cause: markError,
            }),
          );
        }),
      ),
    );

    return {
      appliedTagIds: [],
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  });
}

/**
 * Records its own failure and then succeeds. When the workers stop, it ends
 * between two steps and leaves the stage running, so that recovery resumes it.
 */
export function runAutoTaggingForContentEntity(
  params: RunAutoTaggingParams,
): Effect.Effect<RunAutoTaggingResult, unknown> {
  return Effect.gen(function* () {
    const contentType = yield* Effect.result(resolveContentType(params));
    if (Result.isFailure(contentType)) {
      return params.stageAlreadyRunning
        ? yield* recordAutoTaggingFailure(params, contentType.failure)
        : yield* Effect.fail(contentType.failure);
    }
    return yield* tagContentEntity(params, contentType.success).pipe(
      // A defect of a rule must also close the stage.
      Effect.catchDefect((defect) => Effect.fail(defect)),
      Effect.catch((error) => recordAutoTaggingFailure(params, error)),
    );
  });
}
