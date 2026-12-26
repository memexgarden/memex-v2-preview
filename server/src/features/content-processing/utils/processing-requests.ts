import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync, attemptWrite } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getErrorMessage } from "../../core/utils/error-message";
import {
  nowIso,
  toCommonJson,
  type StageColumns,
} from "./processing-requests-helpers";
import type {
  ContentProcessingRequestUpdate,
  ContentProcessingRequestRow,
} from "../storage/types";
import type {
  AiConnectionUnavailableStage,
  ContentProcessingStorageDeps,
  ContentProcessingStage,
} from "../types";

export type { ContentProcessingRequestRow } from "../types";

const STAGE_COLUMNS: Record<ContentProcessingStage, StageColumns> = {
  fetch: {
    status: "fetch_status",
    attempts: "fetch_attempts",
    error: "fetch_error",
    startedAt: "fetch_started_at",
    finishedAt: "fetch_finished_at",
  },
  enrichment: {
    status: "enrichment_status",
    attempts: "enrichment_attempts",
    error: "enrichment_error",
    startedAt: "enrichment_started_at",
    finishedAt: "enrichment_finished_at",
  },
  indexing: {
    status: "indexing_status",
    attempts: "indexing_attempts",
    error: "indexing_error",
    startedAt: "indexing_started_at",
    finishedAt: "indexing_finished_at",
  },
  auto_tagging: {
    status: "auto_tagging_status",
    attempts: "auto_tagging_attempts",
    error: "auto_tagging_error",
    startedAt: "auto_tagging_started_at",
    finishedAt: "auto_tagging_finished_at",
  },
};

const MAX_WRITE_ROUNDS = 5;

function failAfterConcurrentUpdates(
  requestId: string,
  stage: ContentProcessingStage,
): Effect.Effect<never, Error> {
  return Effect.fail(
    new Error(
      `Could not update the ${stage} stage of request ${requestId} after concurrent updates`,
    ),
  );
}

function isProcessingStage(value: unknown): value is ContentProcessingStage {
  return (
    value === "fetch" ||
    value === "enrichment" ||
    value === "indexing" ||
    value === "auto_tagging"
  );
}

export async function reconcileContentProcessingRequest(params: {
  deps: ContentProcessingStorageDeps;
  requestId?: string;
}): Promise<void> {
  if (!params.requestId) {
    return;
  }

  await params.deps.storage.contentProcessing.updateLockedRequest({
    requestId: params.requestId,
    reconcile: true,
  });
}

export async function loadContentProcessingRequest(params: {
  deps: ContentProcessingStorageDeps;
  requestId: string;
}): Promise<ContentProcessingRequestRow | null> {
  return params.deps.storage.contentProcessing.loadRequest(params.requestId);
}

export async function patchContentProcessingResult(params: {
  deps: ContentProcessingStorageDeps;
  requestId: string;
  resultPatch: Record<string, unknown>;
}): Promise<void> {
  const updated =
    await params.deps.storage.contentProcessing.updateLockedRequest({
      requestId: params.requestId,
      resultPatch: toCommonJson(params.resultPatch),
    });
  if (!updated) throw new Error("Content processing request no longer exists");
}

export async function findActiveContentProcessingRequestForContentEntity(params: {
  deps: FunctionHandlerDeps;
  contentEntityId: string;
  excludeRequestId?: string;
}): Promise<Pick<
  ContentProcessingRequestRow,
  "id" | "current_stage" | "overall_status" | "source"
> | null> {
  return params.deps.storage.contentProcessing.findActiveRequestForContentEntity(
    {
      contentEntityId: params.contentEntityId,
      excludeRequestId: params.excludeRequestId,
    },
  );
}

type StageStart = {
  deps: ContentProcessingStorageDeps;
  requestId?: string;
  stage: ContentProcessingStage;
};

/**
 * Recovery compares the attempts with a maximum, so two runs that start
 * together must both count. A run that lost its lock can meet a resumed one.
 * The patch is stored in the same write as the count.
 */
export function countStageAttempt(params: {
  deps: ContentProcessingStorageDeps;
  requestId: string;
  stage: ContentProcessingStage;
  patch?: ContentProcessingRequestUpdate;
}): Effect.Effect<void, unknown> {
  const { requestId, stage } = params;
  const column = STAGE_COLUMNS[stage].attempts;
  const { contentProcessing } = params.deps.storage;
  return Effect.gen(function* () {
    for (let round = 0; round < MAX_WRITE_ROUNDS; round += 1) {
      const attempts = yield* contentProcessing.loadStageAttempts(
        requestId,
        column,
      );
      if (attempts === null) return;
      const isCounted =
        yield* contentProcessing.updateRequestIfAttemptsUnchanged({
          requestId,
          column,
          attempts,
          patch: { ...params.patch, [column]: attempts + 1 },
        });
      if (isCounted) return;
    }
    return yield* failAfterConcurrentUpdates(requestId, stage);
  });
}

function recordStageStart(params: StageStart): Effect.Effect<void, unknown> {
  const { deps, requestId, stage } = params;
  if (!requestId) return Effect.void;
  const columns = STAGE_COLUMNS[stage];
  return Effect.suspend(() => {
    const patch: Record<string, unknown> = {
      current_stage: stage,
      overall_status: "running",
      [columns.status]: "running",
      [columns.error]: null,
      [columns.startedAt]: nowIso(),
      [columns.finishedAt]: null,
      last_error_stage: null,
      last_error_message: null,
    };
    return countStageAttempt({
      deps,
      requestId,
      stage,
      patch: patch as ContentProcessingRequestUpdate,
    });
  });
}

/** The Promise form for the workflow contract. */
export function markContentProcessingStageRunning(
  params: StageStart,
): Promise<void> {
  return runBoundaryEffect(recordStageStart(params));
}

export async function markContentProcessingStageCompleted(params: {
  deps: ContentProcessingStorageDeps;
  requestId?: string;
  stage: ContentProcessingStage;
  contentEntityId?: string | null;
  contentType?: string | null;
  resultPatch?: Record<string, unknown>;
  completeOverall?: boolean;
  preserveCurrentStage?: boolean;
}): Promise<void> {
  if (!params.requestId) {
    return;
  }

  const columns = STAGE_COLUMNS[params.stage];
  const patch: ContentProcessingRequestUpdate = {
    [columns.status]: "completed",
    [columns.error]: null,
    [columns.finishedAt]: nowIso(),
    last_error_stage: null,
    last_error_message: null,
  };
  if (!params.preserveCurrentStage) {
    patch.current_stage = params.completeOverall ? "completed" : params.stage;
    patch.overall_status = params.completeOverall ? "completed" : "running";
  }
  if (params.contentEntityId !== undefined) {
    patch.content_entity_id = params.contentEntityId;
  }
  if (params.contentType !== undefined) {
    patch.content_type = params.contentType;
  }
  await params.deps.storage.contentProcessing.updateLockedRequest({
    requestId: params.requestId,
    patch,
    resultPatch: params.resultPatch && toCommonJson(params.resultPatch),
    keepFailedStatus: true,
    reconcile: !params.completeOverall,
  });
}

export async function markContentProcessingStageSkipped(params: {
  deps: ContentProcessingStorageDeps;
  requestId?: string;
  stage: ContentProcessingStage;
  completeOverall?: boolean;
  resultPatch?: Record<string, unknown>;
}): Promise<void> {
  if (!params.requestId) {
    return;
  }

  const columns = STAGE_COLUMNS[params.stage];
  const patch: Record<string, unknown> = {
    current_stage: params.completeOverall ? "completed" : params.stage,
    overall_status: params.completeOverall ? "completed" : "running",
    [columns.status]: "skipped",
    [columns.error]: null,
    [columns.finishedAt]: nowIso(),
  };

  await params.deps.storage.contentProcessing.updateLockedRequest({
    requestId: params.requestId,
    patch: patch as ContentProcessingRequestUpdate,
    resultPatch: params.resultPatch && toCommonJson(params.resultPatch),
    keepFailedStatus: true,
    reconcile: !params.completeOverall,
  });
}

export async function markContentProcessingPipelineCompleted(params: {
  deps: FunctionHandlerDeps;
  requestId?: string;
  contentEntityId?: string | null;
  contentType?: string | null;
  resultPatch?: Record<string, unknown>;
}): Promise<void> {
  if (!params.requestId) {
    return;
  }

  const patch: ContentProcessingRequestUpdate = {
    current_stage: "completed",
    overall_status: "completed",
    enrichment_status: "skipped",
    enrichment_finished_at: nowIso(),
    indexing_status: "skipped",
    indexing_finished_at: nowIso(),
    auto_tagging_status: "skipped",
    auto_tagging_finished_at: nowIso(),
    last_error_stage: null,
    last_error_message: null,
  };

  if (params.contentEntityId !== undefined) {
    patch.content_entity_id = params.contentEntityId;
  }
  if (params.contentType !== undefined) {
    patch.content_type = params.contentType;
  }
  await params.deps.storage.contentProcessing.updateLockedRequest({
    requestId: params.requestId,
    patch,
    resultPatch: params.resultPatch && toCommonJson(params.resultPatch),
  });
}

// Queued and receipt-mode saves only report their outcome through this row,
// so the machine-readable code is kept next to the message for clients that
// need to react to a specific failure such as running out of credits.
function withFailureErrorCode(
  resultPatch: Record<string, unknown> | undefined,
  error: unknown,
): Record<string, unknown> {
  const errorCode =
    error != null && typeof error === "object"
      ? (error as { errorCode?: unknown }).errorCode
      : undefined;

  return {
    ...resultPatch,
    errorCode: typeof errorCode === "string" ? errorCode : null,
  };
}

type AiConnectionUnavailableDetails = {
  provider: string;
  connectionId: string | null;
};

/**
 * Provider-runtime's `connection_unavailable` failure: the AI connection a
 * task needs cannot be used and no other connected provider can take it.
 */
function getAiConnectionUnavailableDetails(
  error: unknown,
): AiConnectionUnavailableDetails | null {
  if (error == null || typeof error !== "object") {
    return null;
  }
  const { code, provider, connectionId } = error as {
    code?: unknown;
    provider?: unknown;
    connectionId?: unknown;
  };
  if (
    code !== "connection_unavailable" ||
    typeof provider !== "string" ||
    !provider
  ) {
    return null;
  }
  return {
    provider,
    connectionId: typeof connectionId === "string" ? connectionId : null,
  };
}

type AiConnectionFailure = {
  deps: Pick<FunctionHandlerDeps, "storage">;
  requestId?: string;
  contentEntityId?: string;
  stage: AiConnectionUnavailableStage;
  error: unknown;
};

function recordAiConnectionFailure(
  params: AiConnectionFailure,
): Effect.Effect<void, unknown> {
  const { deps, contentEntityId, stage, error } = params;
  const details = getAiConnectionUnavailableDetails(error);
  if (!details) return Effect.void;
  const { contentProcessing } = deps.storage;
  return Effect.gen(function* () {
    let { requestId } = params;
    if (requestId === undefined && contentEntityId) {
      const active = yield* attempt(() =>
        contentProcessing.findActiveRequestForContentEntity({
          contentEntityId,
        }),
      );
      requestId = active?.id;
    }
    if (!requestId) return;
    const update = {
      requestId,
      aiConnectionUnavailable: toCommonJson({ [stage]: details }),
    };
    yield* attemptWrite(() => contentProcessing.updateLockedRequest(update));
  });
}

/**
 * Keeps which AI connection a save's auto-tagging or summary could not use in
 * `result_payload.aiConnectionUnavailable`, keyed by stage, so the saving
 * client can ask the user to reconnect that provider. Does nothing for any
 * other error. Without a request id, it uses the newest queued or running
 * request for the content entity with pending or running enrichment or indexing.
 */
export function recordAiConnectionUnavailable(
  params: AiConnectionFailure,
): Promise<void> {
  return runBoundaryEffect(recordAiConnectionFailure(params));
}

/**
 * For a summary failure, which never fails a stage: records an unavailable AI
 * connection and reports a failure to record it instead of throwing.
 */
export function recordSummaryAiConnectionUnavailable(params: {
  deps: Pick<FunctionHandlerDeps, "storage" | "services">;
  requestId?: string;
  contentEntityId: string;
  error: unknown;
}): Promise<void> {
  const { deps, requestId, contentEntityId } = params;
  return runBoundaryEffect(
    recordAiConnectionFailure({ ...params, stage: "summary" }).pipe(
      Effect.catch((recordError) =>
        attemptSync(() =>
          deps.services.backendSentry?.captureException(recordError, {
            context: "content-summary:record-ai-connection-unavailable",
            extras: { contentEntityId, processingRequestId: requestId },
          }),
        ),
      ),
      Effect.asVoid,
    ),
  );
}

type StageFailure = {
  deps: ContentProcessingStorageDeps;
  requestId?: string;
  stage: ContentProcessingStage;
  error: unknown;
  resultPatch?: Record<string, unknown>;
};

export function createStageFailurePatch(
  stage: ContentProcessingStage,
  message: string,
): ContentProcessingRequestUpdate {
  const columns = STAGE_COLUMNS[stage];
  return {
    [columns.status]: "failed",
    [columns.error]: message,
    [columns.finishedAt]: nowIso(),
    last_error_stage: stage,
    last_error_message: message,
  };
}

function recordStageFailure(
  params: StageFailure,
  options: { continueOtherStages?: boolean } = {},
): Effect.Effect<void, unknown> {
  const { deps, requestId, stage, error, resultPatch } = params;
  if (!requestId) return Effect.void;
  return Effect.gen(function* () {
    const message = yield* attempt(() => getErrorMessage(error));
    const patch = createStageFailurePatch(stage, message);
    yield* attemptWrite(() =>
      deps.storage.contentProcessing.updateLockedRequest({
        requestId,
        resultPatch: toCommonJson(withFailureErrorCode(resultPatch, error)),
        ...(options.continueOtherStages
          ? { patch, reconcile: true }
          : {
              patch: {
                ...patch,
                current_stage: stage,
                overall_status: "failed",
              },
              // Auto-tagging runs beside the other stages. Its failure must not
              // replace the one that already ended the save.
              keepFailedStatus: stage === "auto_tagging",
            }),
      }),
    );
  });
}

/** The Promise form for the workflow contract. */
export function markContentProcessingStageFailed(
  params: StageFailure,
): Promise<void> {
  return runBoundaryEffect(recordStageFailure(params));
}

export function markContentProcessingStageFailedAndContinue(
  params: StageFailure,
): Promise<void> {
  return runBoundaryEffect(
    recordStageFailure(params, { continueOtherStages: true }),
  );
}

/**
 * Fails a stage only while it has one of these states. Another process can
 * still end it, and its result must win.
 */
export function recordOpenStageFailure(params: {
  deps: ContentProcessingStorageDeps;
  requestId: string;
  stage: ContentProcessingStage;
  openStatuses: string[];
  error: unknown;
}): Effect.Effect<void, unknown> {
  const { deps, requestId, stage, openStatuses, error } = params;
  const { contentProcessing } = deps.storage;
  return Effect.gen(function* () {
    const message = yield* attempt(() => getErrorMessage(error));
    for (let round = 0; round < MAX_WRITE_ROUNDS; round += 1) {
      const request = yield* attempt(() =>
        contentProcessing.loadRequest(requestId),
      );
      if (!request || !openStatuses.includes(request[`${stage}_status`])) {
        return;
      }
      const patch: ContentProcessingRequestUpdate = {
        ...createStageFailurePatch(stage, message),
        current_stage: stage,
        overall_status: "failed",
        result_payload: toCommonJson({
          ...(request.result_payload as Record<string, unknown>),
          ...withFailureErrorCode(undefined, error),
        }),
      };
      if (stage === "auto_tagging" && request.overall_status === "failed") {
        delete patch.current_stage;
        delete patch.last_error_stage;
        delete patch.last_error_message;
      }
      const isRecorded = yield* attemptWrite(() =>
        contentProcessing.updateRequestIfUnchanged({
          requestId,
          updatedAt: request.updated_at,
          patch,
        }),
      );
      if (isRecorded) return;
    }
    return yield* failAfterConcurrentUpdates(requestId, stage);
  });
}

/**
 * Auto-tagging records its own failures and becomes the current stage with
 * them. Another error then belongs to the stage that still runs.
 */
function findStageOfError(
  request: ContentProcessingRequestRow | null,
  message: string,
): ContentProcessingStage {
  if (!isProcessingStage(request?.current_stage)) return "fetch";
  if (
    request.current_stage !== "auto_tagging" ||
    request.auto_tagging_error === message
  ) {
    return request.current_stage;
  }
  const running = (["fetch", "enrichment", "indexing"] as const).find(
    (stage) => request[STAGE_COLUMNS[stage].status] === "running",
  );
  return running ?? request.current_stage;
}

type CurrentStageFailure = Pick<StageFailure, "deps" | "requestId" | "error">;

function recordCurrentStageFailure(
  params: CurrentStageFailure,
): Effect.Effect<void, unknown> {
  const { deps, requestId, error } = params;
  if (!requestId) return Effect.void;
  return Effect.gen(function* () {
    const request = yield* attempt(() =>
      loadContentProcessingRequest({ deps, requestId }),
    );
    const message = yield* attempt(() => getErrorMessage(error));
    yield* recordStageFailure({
      ...params,
      stage: findStageOfError(request, message),
    });
  });
}

/** The Promise form for the workflow contract. */
export function failCurrentContentProcessingStage(
  params: CurrentStageFailure,
): Promise<void> {
  return runBoundaryEffect(recordCurrentStageFailure(params));
}
