import { Cause, Effect, Result } from "effect";
import type { PageInteractionsEvent } from "../logic/types";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { isRejectedCloudRequest } from "@/features/core/utils/is-rejected-cloud-request";
import { isSaveCreditsErrorCode } from "@app/common/features/core/utils/billing/save-credits-error-code";
import type { QueuedSaveRequest } from "@/features/save-outbox/storage/types";
import type {
  SaveContentBatchInput,
  SaveContentFunctionInput,
  SaveContentItemInput,
} from "@app/common/features/page-interactions/handlers/types";
import { normalizeContentEntityForClient } from "./normalize-content-entity";
import { normalizeFailureMessage } from "./normalize-failure-message";
import type {
  OperationContext,
  PageInteractionsBackgroundDeps,
} from "./operation-context";
import {
  isSaveContentBatchOutput,
  isSaveContentOutput,
  normalizeSaveContentOutputForClient,
} from "./save-content-output";

export const SAVE_OUTBOX_ALARM_NAME = "memex-save-outbox-retry";
export const SAVE_OUTBOX_RETRY_INTERVAL_MS = 5 * 60 * 1000;
export const SAVE_OUTBOX_RETRY_INTERVAL_MINUTES = 5;
const SAVE_OUTBOX_REPLAY_BATCH_LIMIT = 25;
const SAVE_CONTENT_FETCH_MAX_ATTEMPTS = 3;
const SAVE_OUTBOX_MAX_REPLAY_FAILURES = SAVE_CONTENT_FETCH_MAX_ATTEMPTS - 1;
const SAVE_OUTBOX_STOPPED_RETRYING_AT = Number.MAX_SAFE_INTEGER;

export function getSaveErrorCode(error: unknown): string | undefined {
  const errorCode =
    error != null && typeof error === "object"
      ? (error as { errorCode?: unknown }).errorCode
      : undefined;

  return typeof errorCode === "string" ? errorCode : undefined;
}

type SaveContext = Pick<OperationContext, "deps" | "events">;

const tryAsync = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export function reportFailure(
  deps: PageInteractionsBackgroundDeps,
  context: string,
  error: unknown,
) {
  deps.services.errorHandling.captureError(
    error instanceof Error ? error : new Error(String(error)),
    { context, errorClass: "yellow" },
  );
}

/**
 * Replaces the queued revisions of a note before the new one is sent. A
 * cleanup that fails later can then only repeat the newest text. The delay
 * keeps the replay away from the running save.
 */
export function stageAnnotationRevision(
  deps: PageInteractionsBackgroundDeps,
  {
    draftSavedAt,
    ...params
  }: { payload: SaveContentItemInput; userId: string; draftSavedAt?: number },
) {
  return Effect.suspend(() => {
    const now = Date.now();
    return deps.storage.saveOutbox.enqueueSaveRequest({
      ...params,
      functionName: "save-content-entity",
      publicOrigin: deps.services.runtimeConfig.publicOrigin,
      source: "direct-save",
      now: draftSavedAt ?? now,
      attemptCount: 0,
      nextRetryAt: now + SAVE_OUTBOX_RETRY_INTERVAL_MS,
    });
  });
}

export function clearSavedAnnotation(
  deps: PageInteractionsBackgroundDeps,
  id: string,
) {
  const context = "page-interactions:clear-note-outbox";
  const outbox = deps.storage.saveOutbox;
  return Effect.gen(function* () {
    const deleted = yield* Effect.result(outbox.deleteSaveRequest(id, true));
    if (Result.isSuccess(deleted)) return;
    reportFailure(deps, context, deleted.failure);
    // Another device can edit the note before the replay repeats this text.
    const stopped = yield* Effect.result(
      outbox.markSaveRequestFailed({
        id,
        now: Date.now(),
        nextRetryAt: SAVE_OUTBOX_STOPPED_RETRYING_AT,
        errorMessage: "Already saved",
        throwOnError: true,
      }),
    );
    if (Result.isFailure(stopped))
      reportFailure(deps, context, stopped.failure);
  });
}

export function publishSaveEvents({
  ctx,
  signal,
  userId,
  expectedUserId,
  events,
}: {
  ctx: SaveContext;
  signal: AbortSignal;
  userId: string;
  expectedUserId?: string;
  events: PageInteractionsEvent[];
}) {
  return Effect.gen(function* () {
    if (expectedUserId === undefined && (signal.aborted || !events.length))
      return;
    const current = yield* Effect.result(
      tryAsync(() => ctx.deps.services.auth.getCurrentUser()),
    );
    if (Result.isFailure(current)) {
      if (expectedUserId !== undefined)
        return yield* Effect.fail(current.failure);
      reportFailure(ctx.deps, "page-interactions:save-events", current.failure);
      return;
    }
    if (current.success?.uid !== userId) {
      if (expectedUserId !== undefined)
        return yield* Effect.fail(new AccountChangedError());
      return;
    }
    for (const event of events) {
      if (signal.aborted) return;
      ctx.events.emitDetached(event);
    }
  });
}

export function enqueueFailedSaveRequest(
  deps: PageInteractionsBackgroundDeps,
  params: {
    payload: SaveContentFunctionInput;
    source: "direct-save" | "batch-save";
    userId: string;
    errorCode?: string;
    /** The replay removes the drafts of the note up to this time. */
    draftSavedAt?: number;
  },
) {
  // Replaying would fail the same way until the user adds credits.
  if (isSaveCreditsErrorCode(params.errorCode)) return Effect.void;

  return Effect.suspend(() => {
    const now = Date.now();
    return deps.storage.saveOutbox.enqueueSaveRequest({
      functionName: "save-content-entity",
      publicOrigin: deps.services.runtimeConfig.publicOrigin,
      payload: params.payload,
      userId: params.userId,
      source: params.source,
      now: params.draftSavedAt ?? now,
      attemptCount: 0,
      nextRetryAt: now,
    });
  }).pipe(
    Effect.asVoid,
    Effect.catch((error) =>
      Effect.sync(() =>
        reportFailure(deps, "page-interactions:save-outbox-enqueue", error),
      ),
    ),
  );
}

const REPLAY_CONTEXT = "page-interactions:save-outbox-replay";

function readSaveReply(
  payload: SaveContentFunctionInput,
  result: unknown,
  events: PageInteractionsEvent[],
): { error: Error; remainingBatch?: SaveContentBatchInput } | undefined {
  if (result == null) {
    return { error: new Error("Missing queued save response") };
  }
  if (!("items" in payload)) {
    if (isSaveContentBatchOutput(result)) {
      return { error: new Error("Invalid queued save batch response") };
    }
    if (isSaveContentOutput(result)) {
      events.push({
        type: result.isNew ? "entityCreated" : "entityUpdated",
        entity: normalizeSaveContentOutputForClient(result),
      });
    }
    return;
  }
  if (
    !isSaveContentBatchOutput(result) ||
    result.results.length !== payload.items.length
  ) {
    return { error: new Error("Invalid queued save batch response") };
  }
  const items: SaveContentBatchInput["items"] = [];
  let message: string | undefined;
  for (const [index, item] of result.results.entries()) {
    if (!item.ok) {
      if (!isSaveCreditsErrorCode(item.errorCode)) {
        items.push(payload.items[index]);
        message ??= item.error;
      }
    } else if (!("queued" in item)) {
      events.push({
        type: item.isNew ? "entityCreated" : "entityUpdated",
        entity: normalizeContentEntityForClient(item.entity),
      });
    }
  }
  if (items.length) {
    return { error: new Error(message), remainingBatch: { ...payload, items } };
  }
}

export function withAnnotationWrite<A>(
  deps: PageInteractionsBackgroundDeps,
  key: { userId: string; annotationId: string },
  work: (rows: QueuedSaveRequest[]) => Effect.Effect<A, unknown>,
) {
  const publicOrigin = deps.services.runtimeConfig.publicOrigin;
  const name = JSON.stringify([
    "annotation",
    publicOrigin,
    key.userId,
    key.annotationId,
  ]);
  return tryAsync(() =>
    deps.annotationLocks.request(name, () =>
      Effect.runPromise(
        deps.storage.saveOutbox
          .listAnnotationRequests({ ...key, publicOrigin })
          .pipe(Effect.flatMap(work)),
      ),
    ),
  );
}

function replayQueuedSaveRequests({
  ctx,
  signal,
  userId,
}: {
  ctx: SaveContext;
  signal: AbortSignal;
  userId: string;
}) {
  return Effect.gen(function* () {
    const { services, storage } = ctx.deps;

    // This read-write transaction leases the batch. Cleanup must not
    // interrupt a claim, a submitted request, or its final storage update.
    const now = Date.now();
    const requests = yield* tryAsync(() =>
      storage.saveOutbox.listDueSaveRequests({
        userId,
        publicOrigin: services.runtimeConfig.publicOrigin,
        now,
        leaseUntil: now + SAVE_OUTBOX_RETRY_INTERVAL_MS,
        limit: SAVE_OUTBOX_REPLAY_BATCH_LIMIT,
      }),
    );

    for (const request of requests) {
      const data =
        request.functionName === "save-content-entity" &&
        "data" in request.payload
          ? request.payload.data
          : undefined;
      const annotationId =
        data && "type" in data && data.type === "annotation"
          ? data.id
          : undefined;
      const replay = () =>
        Effect.gen(function* () {
          const session = yield* tryAsync(() =>
            services.auth.getCurrentSession({
              userId: request.userId,
            }),
          );
          if (!session?.accessToken) return false;
          const options = { accessToken: session.accessToken };
          const reply = yield* Effect.result(
            tryAsync<unknown>(() =>
              request.functionName === "upload-image"
                ? services.cloudFunctions.call<void>(
                    "upload-image",
                    {
                      ...request.payload,
                      skipContentEntitySave: true,
                    },
                    options,
                  )
                : services.cloudFunctions.callFunction(
                    request.functionName,
                    request.payload,
                    options,
                  ),
            ),
          );
          const events: PageInteractionsEvent[] = [];
          let failure:
            | { error: unknown; remainingBatch?: SaveContentBatchInput }
            | undefined;
          if (Result.isFailure(reply)) {
            const error = reply.failure;
            const rejectedImage =
              request.functionName === "upload-image" &&
              isRejectedCloudRequest(error);
            if (
              !rejectedImage &&
              !isSaveCreditsErrorCode(getSaveErrorCode(error))
            ) {
              failure = { error };
            }
          } else if (request.functionName === "save-content-entity") {
            const { payload } = request;
            // A malformed answer counts as a failure, or this row would be sent
            // again after each lease and stop the rows after it.
            const read = yield* Effect.result(
              Effect.try({
                try: () => readSaveReply(payload, reply.success, events),
                catch: (error) => error,
              }),
            );
            failure = Result.isFailure(read)
              ? { error: read.failure }
              : read.success;
          }

          if (failure) {
            const { error, remainingBatch } = failure;
            const failedAt = Date.now();
            // Asset bytes exist only on this device. Back off to hourly
            // retries so a prolonged outage cannot exhaust the save budget.
            const nextRetryAt =
              request.functionName === "upload-image"
                ? failedAt +
                  SAVE_OUTBOX_RETRY_INTERVAL_MS *
                    Math.min(12, 2 ** request.attemptCount)
                : request.attemptCount + 1 >= SAVE_OUTBOX_MAX_REPLAY_FAILURES
                  ? SAVE_OUTBOX_STOPPED_RETRYING_AT
                  : failedAt;
            yield* storage.saveOutbox.markSaveRequestFailed({
              id: request.id,
              errorMessage: normalizeFailureMessage(error),
              payload: remainingBatch,
              now: failedAt,
              nextRetryAt,
            });
            reportFailure(ctx.deps, REPLAY_CONTEXT, error);
          } else {
            if (annotationId && !Result.isFailure(reply)) {
              yield* ctx.deps.annotationBackups.removeDraft({
                userId,
                annotationId,
                savedAt: request.createdAt,
              });
            }
            yield* storage.saveOutbox.deleteSaveRequest(request.id);
          }
          yield* publishSaveEvents({ ctx, signal, userId, events });
          return true;
        });
      const keepGoing = yield* annotationId
        ? withAnnotationWrite(ctx.deps, { userId, annotationId }, (rows) => {
            if (rows[0]?.id === request.id) {
              if (rows[0].attemptCount !== request.attemptCount)
                return Effect.succeed(true);
              return Effect.gen(function* () {
                for (const older of rows.slice(1)) {
                  yield* storage.saveOutbox.deleteSaveRequest(older.id, true);
                }
                return yield* replay();
              });
            }
            return storage.saveOutbox
              .deleteSaveRequest(request.id, true)
              .pipe(Effect.as(true));
          })
        : replay();
      if (!keepGoing) break;
    }
    if (requests.length) {
      yield* publishSaveEvents({
        ctx,
        signal,
        userId,
        events: [{ type: "queuedSavesReplayed" }],
      });
    }
  });
}

/** The account of the last replay. The next one skips the same account. */
export type ReplayedAccount = { userId?: string };

export function replayQueuedSaveRequestsAndReport(
  ctx: SaveContext,
  signal: AbortSignal,
  replayed: ReplayedAccount,
) {
  // A pending interruption can hide a failure when the claim finishes.
  // Keep reporting inside the mask and release only the account lookup.
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const user = yield* restore(
        tryAsync(() => ctx.deps.services.auth.getCurrentUser()),
      );
      if (signal.aborted) return yield* Effect.interrupt;
      if (!user?.uid || user.uid === replayed.userId) return;
      replayed.userId = user.uid;
      yield* replayQueuedSaveRequests({ ctx, signal, userId: user.uid });
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          if (!Cause.hasInterruptsOnly(cause)) {
            reportFailure(ctx.deps, REPLAY_CONTEXT, Cause.squash(cause));
          }
        }),
      ),
    ),
  );
}
