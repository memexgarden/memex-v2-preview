import { Cause, Effect, Result } from "effect";
import type { PageInteractionsEvent } from "../logic/types";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { isCloudOutage } from "@/features/core/utils/is-cloud-outage";
import { isRejectedCloudRequest } from "@/features/core/utils/is-rejected-cloud-request";
import { isSaveCreditsErrorCode } from "@app/common/features/core/utils/billing/save-credits-error-code";
import type {
  QueuedSaveRequest,
  SaveRequestCounter,
} from "@/features/save-outbox/storage/types";
import type {
  SaveContentBatchInput,
  SaveContentFunctionInput,
} from "@app/common/features/page-interactions/handlers/types";
import { normalizeContentEntityForClient } from "./normalize-content-entity";
import { normalizeFailureMessage } from "./normalize-failure-message";
import type {
  OperationContext,
  PageInteractionsBackgroundDeps,
} from "./operation-context";
import { isStoppedByOutage } from "./is-stopped-by-outage";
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
const SAVE_OUTBOX_MAX_PAUSE_INTERVALS = 12;

export function getSaveErrorCode(error: unknown): string | undefined {
  const errorCode =
    error != null && typeof error === "object"
      ? (error as { errorCode?: unknown }).errorCode
      : undefined;

  return typeof errorCode === "string" ? errorCode : undefined;
}

type SaveContext = Pick<OperationContext, "deps" | "events">;

interface SaveRequest {
  payload: SaveContentFunctionInput;
  source: "direct-save" | "batch-save";
  userId: string;
  /** The replay removes the drafts of the note up to this time. */
  draftSavedAt?: number;
}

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
 * In the web app a component can pass an entity with tracked state (see
 * `useLogicState`). IndexedDB refuses the proxies in it, and the server gets
 * JSON anyway.
 */
const toStoredPayload = (payload: SaveContentFunctionInput) =>
  Effect.try({
    try: () => JSON.parse(JSON.stringify(payload)) as SaveContentFunctionInput,
    catch: (error) => error,
  });

function queueSaveRequest(
  deps: PageInteractionsBackgroundDeps,
  { payload, source, userId, draftSavedAt }: SaveRequest,
  retryDelayMs: number,
) {
  return Effect.gen(function* () {
    const now = Date.now();
    return yield* deps.storage.saveOutbox.enqueueSaveRequest({
      functionName: "save-content-entity",
      publicOrigin: deps.services.runtimeConfig.publicOrigin,
      payload: yield* toStoredPayload(payload),
      userId,
      source,
      now: draftSavedAt ?? now,
      attemptCount: 0,
      nextRetryAt: now + retryDelayMs,
    });
  });
}

/**
 * Queues a save before it is sent, so that it survives the end of this
 * background. For a note this replaces the queued revisions, and a cleanup that
 * fails later can only repeat the newest text. The delay keeps a replay away
 * until the sender holds the row.
 */
export const stageSaveRequest = (
  deps: PageInteractionsBackgroundDeps,
  request: SaveRequest,
) => queueSaveRequest(deps, request, SAVE_OUTBOX_RETRY_INTERVAL_MS);

/**
 * Runs `work` while no other background can send the row. The browser frees the
 * row when the background of its sender ends.
 */
export function holdSaveRequest<A>(
  deps: PageInteractionsBackgroundDeps,
  id: string,
  work: Effect.Effect<A, unknown>,
) {
  return tryAsync(() =>
    deps.annotationLocks.request(saveRequestLock(id), () =>
      Effect.runPromise(work),
    ),
  );
}

const saveRequestLock = (id: string) => JSON.stringify(["save-request", id]);

/** The first request failed. The next replay sends the save again. */
export function releaseSaveRequest(
  deps: PageInteractionsBackgroundDeps,
  { id, error }: { id: string; error: unknown },
) {
  return Effect.suspend(() => {
    const now = Date.now();
    return deps.storage.saveOutbox.markSaveRequestFailed({
      id,
      errorMessage: normalizeFailureMessage(error),
      now,
      nextRetryAt: now,
    });
  });
}

export function clearSavedRequest(
  deps: PageInteractionsBackgroundDeps,
  id: string,
) {
  const context = "page-interactions:clear-save-outbox";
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

export function reportUnqueuedSave(
  deps: PageInteractionsBackgroundDeps,
  error: unknown,
) {
  reportFailure(deps, "page-interactions:save-outbox-enqueue", error);
}

export function enqueueFailedSaveRequest(
  deps: PageInteractionsBackgroundDeps,
  { errorCode, ...request }: SaveRequest & { errorCode?: string },
) {
  // Replaying would fail the same way until the user adds credits.
  if (isSaveCreditsErrorCode(errorCode)) return Effect.void;

  return queueSaveRequest(deps, request, 0).pipe(
    Effect.asVoid,
    Effect.catch((error) => Effect.sync(() => reportUnqueuedSave(deps, error))),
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

/** The count that sets the pause of an outage. */
const outageCounterOf = (row: QueuedSaveRequest): SaveRequestCounter =>
  // Every failure of an image upload counts as an attempt.
  row.functionName === "upload-image" ? "attemptCount" : "outageCount";

/** An outage gets longer pauses without an end. Other failures stop soon. */
function planRetry(
  request: QueuedSaveRequest,
  { isDown, failedAt }: { isDown: boolean; failedAt: number },
) {
  const { attemptCount, outageCount = 0 } = request;
  const after = (intervals: number) =>
    failedAt +
    SAVE_OUTBOX_RETRY_INTERVAL_MS *
      Math.min(SAVE_OUTBOX_MAX_PAUSE_INTERVALS, intervals);
  if (request.functionName === "upload-image") {
    // Asset bytes exist only on this device, so an upload never stops.
    return {
      counter: outageCounterOf(request),
      nextRetryAt: after(2 ** attemptCount),
    };
  }
  if (isDown) {
    // The timer already waits one interval before the first repeat.
    return {
      counter: outageCounterOf(request),
      nextRetryAt: after(2 ** outageCount - 1),
    };
  }
  return {
    counter: "attemptCount",
    nextRetryAt:
      attemptCount + 1 >= SAVE_OUTBOX_MAX_REPLAY_FAILURES
        ? SAVE_OUTBOX_STOPPED_RETRYING_AT
        : failedAt,
  } as const;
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

/**
 * True for a save that failed and waits for its next replay. Only the pause or
 * the lease of a replay keeps it back, and the lock of the row stops a second
 * sender. A save without a failure can still be on its way.
 */
const waitsAfterFailure = (row: QueuedSaveRequest) =>
  row.nextRetryAt !== SAVE_OUTBOX_STOPPED_RETRYING_AT &&
  row.lastErrorMessage !== undefined;

/** Returns true when the next batch has to follow now. */
function replayQueuedSaveRequests({
  ctx,
  signal,
  userId,
  endsPauses,
}: {
  ctx: SaveContext;
  signal: AbortSignal;
  userId: string;
  endsPauses: boolean;
}): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const { services, storage } = ctx.deps;

    // This read-write transaction leases the batch. Cleanup must not
    // interrupt a claim, a submitted request, or its final storage update.
    const now = Date.now();
    const requests = yield* storage.saveOutbox.claimSaveRequests({
      userId,
      publicOrigin: services.runtimeConfig.publicOrigin,
      isDue: (row) =>
        row.nextRetryAt <= now ||
        isStoppedByOutage(row) ||
        (endsPauses && waitsAfterFailure(row)),
      leaseUntil: now + SAVE_OUTBOX_RETRY_INTERVAL_MS,
      limit: SAVE_OUTBOX_REPLAY_BATCH_LIMIT,
      // The next pause of these saves is then short again.
      resetsCounter: endsPauses ? outageCounterOf : undefined,
    });
    let arrivedCount = 0;
    let hasFailure = false;

    for (const claimed of requests) {
      const data =
        claimed.functionName === "save-content-entity" &&
        "data" in claimed.payload
          ? claimed.payload.data
          : undefined;
      const annotationId =
        data && "type" in data && data.type === "annotation"
          ? data.id
          : undefined;
      const send = (request: QueuedSaveRequest) =>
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
            hasFailure = true;
            const { error, remainingBatch } = failure;
            const failedAt = Date.now();
            const isDown = Result.isFailure(reply) && isCloudOutage(error);
            const errorMessage = normalizeFailureMessage(error);
            yield* storage.saveOutbox.markSaveRequestFailed({
              ...planRetry(request, { isDown, failedAt }),
              id: request.id,
              errorMessage,
              payload: remainingBatch,
              now: failedAt,
            });
            // One outage can last for many repeats with the same error.
            if (
              !isDown ||
              !claimed.outageCount ||
              request.lastErrorMessage !== errorMessage
            )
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
            arrivedCount += 1;
          }
          yield* publishSaveEvents({ ctx, signal, userId, events });
          return true;
        });
      const replay = () =>
        tryAsync(() =>
          ctx.deps.annotationLocks.request(
            saveRequestLock(claimed.id),
            { ifAvailable: true },
            (lock) =>
              Effect.runPromise(
                Effect.gen(function* () {
                  if (!lock) return true;
                  // Another sender can have finished the row since the claim.
                  const request = yield* storage.saveOutbox.getSaveRequest(
                    claimed.id,
                  );
                  return request?.updatedAt === claimed.updatedAt
                    ? yield* send(request)
                    : true;
                }),
              ),
          ),
        );
      const keepGoing = yield* annotationId
        ? withAnnotationWrite(ctx.deps, { userId, annotationId }, (rows) => {
            if (rows[0]?.id === claimed.id) {
              return Effect.gen(function* () {
                for (const older of rows.slice(1)) {
                  yield* storage.saveOutbox.deleteSaveRequest(older.id, true);
                }
                return yield* replay();
              });
            }
            return storage.saveOutbox
              .deleteSaveRequest(claimed.id, true)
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
    return (
      endsPauses &&
      requests.length === SAVE_OUTBOX_REPLAY_BATCH_LIMIT &&
      arrivedCount > 0 &&
      !hasFailure
    );
  });
}

/** The account of the last replay. The next one skips the same account. */
export type ReplayedAccount = { userId?: string };

export function replayQueuedSaveRequestsAndReport(
  ctx: SaveContext,
  signal: AbortSignal,
  replayed: ReplayedAccount,
  { endsPauses = false } = {},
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
      const replayBatch = () =>
        replayQueuedSaveRequests({
          ctx,
          signal,
          userId: user.uid,
          endsPauses,
        });
      let mayHaveMore = yield* replayBatch();
      while (mayHaveMore && !signal.aborted) mayHaveMore = yield* replayBatch();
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
