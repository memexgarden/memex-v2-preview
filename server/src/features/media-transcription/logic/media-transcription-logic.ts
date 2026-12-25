import { Effect, Schedule } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync, DATABASE_RETRY } from "../../core/utils/attempt";
import { OLD_ITEM_LIMIT } from "../../core/utils/end-old-items";
import {
  JOB_STOP_LIMIT,
  onStop,
  stopWithin,
} from "../../core/utils/stop-within";
import {
  MEDIA_TRANSCRIPTION_SOURCE,
  getMediaTranscriptionPayloadMetadata,
  sortMediaTranscriptionRows,
  type MediaTranscriptionPayloadMetadata,
} from "../../page-interactions/types";
import { TranscriptStoreError } from "../types";
import type {
  MediaTranscriptionProcessingRequest,
  MediaTranscriptionStorageInterface,
  UnfinishedMediaTranscriptionRequest,
} from "../storage/media-transcription-storage";

const MAX_TRANSCRIPTION_ATTEMPTS = 3;
// A request that takes the process down with it must not run at every start.
const MAX_RECOVERY_RUNS = 3;
const RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000;

export type MediaTranscriptionCall = {
  requestId: string;
  /** Started by the worker, not by a caller: only for work that nobody does. */
  recovery: boolean;
  /** Runs a request again that already failed. */
  retryFailed: boolean;
};

export type MediaTranscriptionResult = {
  completed: number;
  failed: number;
  skipped: number;
};

type RequestOutcome = keyof MediaTranscriptionResult;

type RunnableRow = MediaTranscriptionProcessingRequest & {
  content_entity_id: string;
  content_type: string;
};

type RequestRun = {
  functionDeps: FunctionHandlerDeps;
  row: RunnableRow;
  metadata: MediaTranscriptionPayloadMetadata;
  /** The indexing that a stopped run started has ended without it. */
  indexed: boolean;
};

interface MediaTranscriptionLogicProps {
  storage: MediaTranscriptionStorageInterface;
  createFunctionDeps(userId: string | null): FunctionHandlerDeps;
}

/** A write that a stop does not leave running without its owner. */
function write(run: () => Promise<void>): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(attempt(run));
}

function assertRunnable(
  row: MediaTranscriptionProcessingRequest,
): asserts row is RunnableRow {
  if (!row.content_entity_id) {
    throw new Error("Media transcription request is missing content entity id");
  }
  if (!row.content_type) {
    throw new Error("Media transcription request is missing content type");
  }
}

export class MediaTranscriptionLogic extends Logic<
  MediaTranscriptionLogicProps,
  Record<string, never>
> {
  constructor(deps: MediaTranscriptionLogicProps) {
    super({ deps, initialState: {} });
  }

  listUnfinishedRequests(): Effect.Effect<
    UnfinishedMediaTranscriptionRequest[],
    unknown
  > {
    return Effect.suspend(() =>
      this.deps.storage.listUnfinishedProcessingRequests({
        source: MEDIA_TRANSCRIPTION_SOURCE,
        updatedSince: new Date(Date.now() - RECOVERY_WINDOW_MS).toISOString(),
      }),
    ).pipe(Effect.retry(DATABASE_RETRY));
  }

  /** Ends the requests that are too old for the recovery. */
  endOldRequests(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const updatedBefore = new Date(
        Date.now() - RECOVERY_WINDOW_MS,
      ).toISOString();
      const requestIds = yield* this.deps.storage
        .listOldProcessingRequests({
          source: MEDIA_TRANSCRIPTION_SOURCE,
          updatedBefore,
          limit: OLD_ITEM_LIMIT,
        })
        .pipe(Effect.retry(DATABASE_RETRY));
      const deps = yield* attemptSync(() => this.deps.createFunctionDeps(null));
      yield* deps.pageInteractionsRuntimeWorkflow.contentProcessing.endOldContentProcessingRequests(
        {
          deps,
          kind: "media-transcription",
          requestIds,
          updatedBefore,
          error: new Error(
            "This transcription stopped before it finished. Save the item again to retry.",
          ),
        },
      );
    });
  }

  /**
   * Transcribes the requests of one content entity, one after the other in
   * media order: the price of a video depends on the stored durations of the
   * videos before it.
   */
  processRequests(
    calls: MediaTranscriptionCall[],
  ): Effect.Effect<MediaTranscriptionResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const callsById = new Map(calls.map((call) => [call.requestId, call]));
      const rows = sortMediaTranscriptionRows(
        yield* this.loadRequests([...callsById.keys()]),
      );
      const result = {
        completed: 0,
        failed: 0,
        skipped: callsById.size - rows.length,
      };
      for (const row of rows) {
        const call = callsById.get(row.id);
        if (call) result[yield* this.processRequest(row, call)] += 1;
      }
      return result;
    });
  }

  private loadRequests(requestIds: string[]) {
    return this.deps.storage
      .listProcessingRequestsByIds({
        source: MEDIA_TRANSCRIPTION_SOURCE,
        requestIds,
      })
      .pipe(Effect.retry(DATABASE_RETRY));
  }

  private processRequest(
    listed: MediaTranscriptionProcessingRequest,
    call: MediaTranscriptionCall,
  ): Effect.Effect<RequestOutcome, unknown> {
    return Effect.gen({ self: this }, function* () {
      const functionDeps = yield* Effect.try({
        try: () => this.deps.createFunctionDeps(listed.user_id),
        catch: (error) => error,
      });
      // Earlier videos can take an hour, so read the row again under its key.
      const work = this.loadRequests([listed.id]).pipe(
        Effect.flatMap(([row]) => {
          if (
            !row ||
            row.overall_status === "completed" ||
            (row.overall_status === "failed" && !call.retryFailed)
          ) {
            return Effect.succeed<RequestOutcome>("skipped");
          }
          return stopWithin(this.runRequest({ functionDeps, row, call }), {
            limit: JOB_STOP_LIMIT,
            onLimit: () =>
              functionDeps.services.logger.warn(
                "[media-transcription-processing] stopped before the request was stored",
                { requestId: row.id },
              ),
          });
        }),
      );
      const { workOwnership } = functionDeps.services;
      const key = `content-processing:${listed.id}`;
      if (!call.recovery) return yield* workOwnership.hold(key, work);
      const owned = yield* workOwnership.runIfFree(key, work);
      return owned.acquired ? owned.result : "skipped";
    });
  }

  private runRequest(params: {
    functionDeps: FunctionHandlerDeps;
    row: MediaTranscriptionProcessingRequest;
    call: MediaTranscriptionCall;
  }): Effect.Effect<RequestOutcome, unknown> {
    const { functionDeps, row, call } = params;
    return Effect.gen({ self: this }, function* () {
      const run = yield* Effect.try({
        try: (): RequestRun => {
          assertRunnable(row);
          const metadata = getMediaTranscriptionPayloadMetadata(
            row.original_payload,
          );
          if (!metadata) {
            throw new Error("Media transcription request payload is invalid");
          }
          if (call.recovery && row.fetch_attempts >= MAX_RECOVERY_RUNS) {
            throw new Error(
              `Media transcription stopped without finishing in ${row.fetch_attempts} runs`,
            );
          }
          return {
            functionDeps,
            row,
            metadata,
            indexed:
              call.recovery &&
              row.enrichment_status === "completed" &&
              row.indexing_status === "completed",
          };
        },
        catch: (error) => error,
      });
      const enrichmentStatus = yield* this.beginRun(run);
      yield* onStop(
        Effect.interruptible(
          enrichmentStatus
            ? this.finishRequest(run, enrichmentStatus)
            : this.transcribe(run).pipe(
                Effect.flatMap((status) => this.finishRequest(run, status)),
              ),
        ),
        () => this.giveRunBack(run),
      );
      return "completed" as const;
    }).pipe(
      Effect.catch((error) =>
        this.recordFailure({ functionDeps, row, error }).pipe(
          Effect.as("failed" as const),
        ),
      ),
      Effect.uninterruptible,
    );
  }

  /** The limit on runs is for a request that ends the process, not for a stop. */
  private giveRunBack({ functionDeps, row }: RequestRun): Effect.Effect<void> {
    return attempt(() =>
      functionDeps.storage.contentProcessing.updateRequest(row.id, {
        fetch_attempts: row.fetch_attempts,
      }),
    ).pipe(
      Effect.retry(DATABASE_RETRY),
      Effect.catch((error) =>
        Effect.sync(() => {
          functionDeps.services.logger.warn(
            "[media-transcription-processing] could not give the run back",
            { requestId: row.id, error },
          );
        }),
      ),
    );
  }

  /** Returns how the transcription ended when an earlier run finished it. */
  private beginRun({
    functionDeps,
    row,
    indexed,
  }: RequestRun): Effect.Effect<"completed" | "skipped" | null, unknown> {
    const finished =
      row.enrichment_status === "completed" ||
      row.enrichment_status === "skipped"
        ? row.enrichment_status
        : null;
    return Effect.suspend(() => {
      const now = new Date().toISOString();
      return attempt(() =>
        functionDeps.storage.contentProcessing.updateRequest(row.id, {
          current_stage: "enrichment",
          overall_status: "running",
          fetch_status: "completed",
          fetch_attempts: row.fetch_attempts + 1,
          fetch_error: null,
          fetch_started_at: now,
          fetch_finished_at: now,
          ...(finished
            ? {}
            : {
                enrichment_status: "pending",
                enrichment_error: null,
                enrichment_started_at: null,
                enrichment_finished_at: null,
              }),
          ...(indexed
            ? {}
            : {
                indexing_status: "pending",
                indexing_error: null,
                indexing_started_at: null,
                indexing_finished_at: null,
              }),
          auto_tagging_status: "pending",
          auto_tagging_error: null,
          auto_tagging_started_at: null,
          auto_tagging_finished_at: null,
          last_error_stage: null,
          last_error_message: null,
        }),
      );
    }).pipe(Effect.as(finished));
  }

  private transcribe(
    run: RequestRun,
  ): Effect.Effect<"completed" | "skipped", unknown> {
    const { functionDeps, row, metadata } = run;
    const workflow = functionDeps.pageInteractionsRuntimeWorkflow;
    const { contentProcessing } = workflow;
    return Effect.gen(function* () {
      yield* write(() =>
        contentProcessing.markContentProcessingStageRunning({
          deps: functionDeps,
          requestId: row.id,
          stage: "enrichment",
        }),
      );
      const result = yield* workflow
        .transcribeAndPersistContentMedia({
          deps: functionDeps,
          contentEntityId: row.content_entity_id,
          contentType: row.content_type,
          mediaIndex: metadata.mediaIndex,
          urls: metadata.source.urls,
          skipBilling: metadata.skipBilling,
          processingRequestId: row.id,
        })
        .pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              functionDeps.services.logger.warn(
                "[media-transcription-processing] attempt failed",
                { requestId: row.id, error },
              );
            }),
          ),
          Effect.retry({
            // Another try after the payment would pay again.
            while: (error) =>
              !(error instanceof SaveInsufficientCreditsError) &&
              !(error instanceof TranscriptStoreError),
            times: MAX_TRANSCRIPTION_ATTEMPTS - 1,
            schedule: Schedule.exponential("2 seconds"),
          }),
        );
      const stage = {
        deps: functionDeps,
        requestId: row.id,
        stage: "enrichment" as const,
        resultPatch: {
          mediaTranscription: { id: row.id, ...metadata, result },
        },
      };
      if (result.status === "superseded") {
        yield* write(() =>
          contentProcessing.markContentProcessingStageSkipped(stage),
        );
        return "skipped" as const;
      }
      yield* write(() =>
        contentProcessing.markContentProcessingStageCompleted(stage),
      );
      return "completed" as const;
    });
  }

  private finishRequest(
    { functionDeps, row, indexed }: RequestRun,
    enrichmentStatus: "completed" | "skipped",
  ): Effect.Effect<void, unknown> {
    const { contentProcessing } = functionDeps.pageInteractionsRuntimeWorkflow;
    return Effect.gen({ self: this }, function* () {
      if (!indexed) {
        // The save that owns the request indexes and tags after all its videos.
        yield* enrichmentStatus === "completed" && !row.parent_request_id
          ? this.indexContent({ functionDeps, row })
          : write(() =>
              contentProcessing.markContentProcessingStageSkipped({
                deps: functionDeps,
                requestId: row.id,
                stage: "indexing",
              }),
            );
      }
      yield* write(() =>
        contentProcessing.markContentProcessingStageSkipped({
          deps: functionDeps,
          requestId: row.id,
          stage: "auto_tagging",
          completeOverall: true,
        }),
      );
    });
  }

  private indexContent({
    functionDeps,
    row,
  }: Pick<RequestRun, "functionDeps" | "row">): Effect.Effect<void, unknown> {
    return attempt(async () => {
      if (!functionDeps.invokeRegisteredFunction) {
        throw new Error(
          "Media transcription requires direct function invocation",
        );
      }
      const result = await functionDeps.invokeRegisteredFunction(
        "index-content",
        {
          entity_id: row.content_entity_id,
          type: row.content_type,
          force: true,
          user_id: functionDeps.userId ?? undefined,
          processing_request_id: row.id,
        },
        { userId: functionDeps.userId },
      );
      const { success, message } = (result ?? {}) as {
        success?: unknown;
        message?: unknown;
      };
      if (success === false) {
        throw new Error(
          typeof message === "string"
            ? message
            : "index-content invocation returned success=false",
        );
      }
    });
  }

  private recordFailure(params: {
    functionDeps: FunctionHandlerDeps;
    row: MediaTranscriptionProcessingRequest;
    error: unknown;
  }): Effect.Effect<void, unknown> {
    const { functionDeps, row, error } = params;
    return Effect.gen(function* () {
      if (!(error instanceof SaveInsufficientCreditsError)) {
        functionDeps.services.backendSentry.captureException(error, {
          context: "media-transcription-request-failed",
          extras: {
            requestId: row.id,
            contentEntityId: row.content_entity_id,
            contentType: row.content_type,
          },
        });
      }
      yield* attempt(() =>
        functionDeps.pageInteractionsRuntimeWorkflow.contentProcessing.failCurrentContentProcessingStage(
          { deps: functionDeps, requestId: row.id, error },
        ),
      ).pipe(Effect.retry(DATABASE_RETRY));
    });
  }
}
