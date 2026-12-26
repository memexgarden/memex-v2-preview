import type { Effect } from "effect";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type { ContentProcessingRequestRow } from "./storage/types";

export type { ContentProcessingRequestRow } from "./storage/types";

export type ContentProcessingRetryPayload<T> = T & {
  forceProcessing?: boolean;
};

export class ContentProcessingPendingError extends Error {
  readonly code = "CONTENT_PROCESSING_PENDING";
  readonly retryable = true;

  constructor(
    message: string,
    readonly requestId: string,
    readonly currentStage: string,
    readonly retryAfterMs: number,
  ) {
    super(message);
    this.name = "ContentProcessingPendingError";
  }
}

export type AiConnectionUnavailableStage = "auto_tagging" | "summary";

/** The operations on the processing requests of saved content. */
export type ContentProcessingOperations = {
  /**
   * Keeps which AI connection a save's auto-tagging or summary could not use.
   * Does nothing for any other error.
   */
  recordAiConnectionUnavailable: (params: {
    deps: Pick<FunctionHandlerDeps, "storage">;
    requestId?: string;
    contentEntityId?: string;
    stage: AiConnectionUnavailableStage;
    error: unknown;
  }) => Promise<void>;
  reconcileContentProcessingRequest: (params: {
    deps: ContentProcessingStorageDeps;
    requestId?: string;
  }) => Promise<void>;
  failCurrentContentProcessingStage: (params: {
    deps: ContentProcessingStorageDeps;
    requestId?: string;
    error: unknown;
  }) => Promise<void>;
  /**
   * Ends requests that are too old for a recovery. Returns the ones it ended.
   * `updatedBefore` keeps a request that changed after it was listed.
   */
  endOldContentProcessingRequests: (params: {
    deps: ContentProcessingStorageDeps & {
      services: Pick<
        FunctionHandlerDeps["services"],
        "backendSentry" | "logger" | "workOwnership"
      >;
    };
    kind: string;
    requestIds: string[];
    updatedBefore?: string;
    error: Error;
    isOwnedElsewhere?: (
      request: ContentProcessingRequestRow,
    ) => Effect.Effect<boolean, unknown>;
    /** Only the tags of the item are missing, so it ends as completed. */
    isSavedWithoutTags?: (
      request: ContentProcessingRequestRow,
    ) => Effect.Effect<boolean, unknown>;
    /** The item is fine by a newer save, so its failure must not show. */
    isReplaced?: (
      request: ContentProcessingRequestRow,
    ) => Effect.Effect<boolean, unknown>;
    /** Runs for a request that ended and that no newer save replaced. */
    onEnded?: (
      request: ContentProcessingRequestRow,
    ) => Effect.Effect<void, unknown>;
  }) => Effect.Effect<string[]>;
  findActiveContentProcessingRequestForContentEntity: (params: {
    deps: FunctionHandlerDeps;
    contentEntityId: string;
    excludeRequestId?: string;
  }) => Promise<Pick<
    ContentProcessingRequestRow,
    "id" | "current_stage" | "overall_status" | "source"
  > | null>;
  loadContentProcessingRequest: (params: {
    deps: ContentProcessingStorageDeps;
    requestId: string;
  }) => Promise<ContentProcessingRequestRow | null>;
  markContentProcessingPipelineCompleted: (params: {
    deps: FunctionHandlerDeps;
    requestId?: string;
    contentEntityId?: string | null;
    contentType?: string | null;
    resultPatch?: Record<string, unknown>;
  }) => Promise<void>;
  markContentProcessingStageCompleted: (params: {
    deps: ContentProcessingStorageDeps;
    requestId?: string;
    stage: ContentProcessingStage;
    contentEntityId?: string | null;
    contentType?: string | null;
    resultPatch?: Record<string, unknown>;
    completeOverall?: boolean;
    preserveCurrentStage?: boolean;
  }) => Promise<void>;
  markContentProcessingStageFailed: (params: {
    deps: ContentProcessingStorageDeps;
    requestId?: string;
    stage: ContentProcessingStage;
    error: unknown;
    resultPatch?: Record<string, unknown>;
  }) => Promise<void>;
  markContentProcessingStageFailedAndContinue: (params: {
    deps: ContentProcessingStorageDeps;
    requestId?: string;
    stage: ContentProcessingStage;
    error: unknown;
    resultPatch?: Record<string, unknown>;
  }) => Promise<void>;
  markContentProcessingStageRunning: (params: {
    deps: ContentProcessingStorageDeps;
    requestId?: string;
    stage: ContentProcessingStage;
  }) => Promise<void>;
  markContentProcessingStageSkipped: (params: {
    deps: ContentProcessingStorageDeps;
    requestId?: string;
    stage: ContentProcessingStage;
    completeOverall?: boolean;
    resultPatch?: Record<string, unknown>;
  }) => Promise<void>;
  patchContentProcessingResult: (params: {
    deps: ContentProcessingStorageDeps;
    requestId: string;
    resultPatch: Record<string, unknown>;
  }) => Promise<void>;
  /**
   * For a summary failure, which never fails a stage: records an unavailable AI
   * connection and reports a failure to record it instead of throwing.
   */
  recordSummaryAiConnectionUnavailable: (params: {
    deps: Pick<FunctionHandlerDeps, "storage" | "services">;
    requestId?: string;
    contentEntityId: string;
    error: unknown;
  }) => Promise<void>;
  createContentProcessingRequest: (params: {
    deps: ContentProcessingStorageDeps & Pick<FunctionHandlerDeps, "userId">;
    payload: unknown;
    source?: string;
    parentRequestId?: string | null;
    userId?: string | null;
    contentEntityId?: string | null;
    contentType?: string | null;
    status?: ContentProcessingOverallStatus;
    currentStage?: ContentProcessingStage | "completed";
    resultPayload?: Record<string, unknown>;
    skipAutoTagging?: boolean;
    skipAutoTaggingReason?: string;
    retryFailedMatchingPayload?: boolean;
    migration?: {
      runId: string;
      itemId: string;
      itemKind: string;
    };
  }) => Promise<{ id: string; retried?: boolean }>;
  createQueuedContentProcessingChild: (params: {
    deps: FunctionHandlerDeps;
    parentRequestId: string;
    payload: unknown;
    source: string;
    userId?: string | null;
    contentEntityId?: string | null;
    contentType?: string | null;
    resultPayload?: Record<string, unknown>;
  }) => Promise<{ id: string; retried?: boolean }>;
  restartFailedContentProcessingRequestById: (params: {
    deps: FunctionHandlerDeps;
    request: ContentProcessingRequestRow;
    userId: string;
  }) => Promise<void>;
  waitForContentProcessingStage: (params: {
    deps: FunctionHandlerDeps;
    requestId?: string;
    stage: ContentProcessingStage;
    timeoutMs?: number;
    pollIntervalMs?: number;
    stopWhenCanonicalChunksReady?: boolean;
    signal?: AbortSignal;
  }) => Promise<void>;
};

export type ContentProcessingStorageDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "contentProcessing">;
};

export type ContentProcessingStage =
  "fetch" | "enrichment" | "indexing" | "auto_tagging";

export type ContentProcessingOverallStatus =
  "queued" | "running" | "completed" | "failed";

export type ContentProcessingRecoveryResult = {
  unfinishedRequestCount: number;
  resumedRequestCount: number;
  endedRequestCount: number;
  failedRequestCount: number;
  embeddedEntityCount: number;
  failedEmbeddingEntityCount: number;
};

export interface ContentProcessingRecoveryLogicInterface {
  recover(): Effect.Effect<ContentProcessingRecoveryResult, unknown>;
}
