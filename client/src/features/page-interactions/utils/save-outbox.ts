import { isRejectedCloudRequest } from "@/features/core/utils/is-rejected-cloud-request";
import { isSaveCreditsErrorCode } from "@app/common/features/entitlements/save-insufficient-credits-error";
import type {
  SaveContentBatchInput,
  SaveContentFunctionInput,
} from "@app/common/features/page-interactions/cloud-functions/types";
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

export async function enqueueFailedSaveRequest(
  deps: PageInteractionsBackgroundDeps,
  params: {
    payload: SaveContentFunctionInput;
    source: "direct-save" | "batch-save";
    userId?: string;
    errorCode?: string;
  },
): Promise<void> {
  // Replaying would fail the same way until the user adds credits.
  if (isSaveCreditsErrorCode(params.errorCode)) {
    return;
  }

  const userId =
    params.userId ?? (await deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return;
  }

  try {
    const now = Date.now();
    await deps.storage.saveOutbox.enqueueSaveRequest({
      functionName: "save-content-entity",
      publicOrigin: deps.services.runtimeConfig.publicOrigin,
      payload: params.payload,
      userId,
      source: params.source,
      now,
      attemptCount: 0,
      nextRetryAt: now,
    });
  } catch (error) {
    const reportedError =
      error instanceof Error ? error : new Error(String(error));
    deps.services.errorHandling.captureError(reportedError, {
      context: "page-interactions:save-outbox-enqueue",
      errorClass: "yellow",
    });
  }
}

async function replayQueuedSaveRequestsOnce(
  ctx: Pick<OperationContext, "deps" | "events">,
): Promise<void> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return;
  }

  const replayStartedAt = Date.now();
  const queuedRequests = await ctx.deps.storage.saveOutbox.listDueSaveRequests({
    userId,
    publicOrigin: ctx.deps.services.runtimeConfig.publicOrigin,
    now: replayStartedAt,
    leaseUntil: replayStartedAt + SAVE_OUTBOX_RETRY_INTERVAL_MS,
    limit: SAVE_OUTBOX_REPLAY_BATCH_LIMIT,
  });

  for (const queuedRequest of queuedRequests) {
    const session = await ctx.deps.services.auth.getCurrentSession({
      userId: queuedRequest.userId,
    });
    if (!session?.accessToken) break;

    let remainingBatch: SaveContentBatchInput | undefined;
    try {
      if (queuedRequest.functionName === "upload-image") {
        // Replay only the content-addressed asset. Its selector
        // may already have been edited or deleted.
        await ctx.deps.services.cloudFunctions.call(
          "upload-image",
          {
            ...queuedRequest.payload,
            skipContentEntitySave: true,
          },
          { accessToken: session.accessToken },
        );
        await ctx.deps.storage.saveOutbox.deleteSaveRequest(queuedRequest.id);
        continue;
      }
      const result = await ctx.deps.services.cloudFunctions.callFunction(
        queuedRequest.functionName,
        queuedRequest.payload,
        { accessToken: session.accessToken },
      );

      if (isSaveContentBatchOutput(result)) {
        const payload = queuedRequest.payload;
        if (
          !("items" in payload) ||
          result.results.length !== payload.items.length
        ) {
          throw new Error("Invalid queued save batch response");
        }

        const failedItems: SaveContentBatchInput["items"] = [];
        let failureMessage: string | undefined;
        for (const [index, item] of result.results.entries()) {
          if (!item.ok) {
            if (!isSaveCreditsErrorCode(item.errorCode)) {
              failedItems.push(payload.items[index]);
              failureMessage ??= item.error;
            }
            continue;
          }
          if ("queued" in item) {
            continue;
          }

          const entity = normalizeContentEntityForClient(item.entity);
          ctx.events.emitDetached({
            type: item.isNew ? "entityCreated" : "entityUpdated",
            entity,
          });
        }
        if (failedItems.length > 0) {
          remainingBatch = { ...payload, items: failedItems };
          throw new Error(failureMessage);
        }
      } else if (isSaveContentOutput(result)) {
        const entity = normalizeSaveContentOutputForClient(result);
        ctx.events.emitDetached({
          type: result.isNew ? "entityCreated" : "entityUpdated",
          entity,
        });
      }

      await ctx.deps.storage.saveOutbox.deleteSaveRequest(queuedRequest.id);
    } catch (error) {
      if (
        (queuedRequest.functionName === "upload-image" &&
          isRejectedCloudRequest(error)) ||
        isSaveCreditsErrorCode(getSaveErrorCode(error))
      ) {
        await ctx.deps.storage.saveOutbox.deleteSaveRequest(queuedRequest.id);
        continue;
      }

      const nextReplayFailureCount = queuedRequest.attemptCount + 1;
      const now = Date.now();
      // Asset bytes exist only on this device. Back off to hourly
      // retries so a prolonged outage cannot exhaust the save budget.
      const nextRetryAt =
        queuedRequest.functionName === "upload-image"
          ? now +
            SAVE_OUTBOX_RETRY_INTERVAL_MS *
              Math.min(12, 2 ** queuedRequest.attemptCount)
          : nextReplayFailureCount >= SAVE_OUTBOX_MAX_REPLAY_FAILURES
            ? SAVE_OUTBOX_STOPPED_RETRYING_AT
            : now;
      await ctx.deps.storage.saveOutbox.markSaveRequestFailed({
        id: queuedRequest.id,
        errorMessage: normalizeFailureMessage(error),
        payload: remainingBatch,
        now,
        nextRetryAt,
      });

      const reportedError =
        error instanceof Error ? error : new Error(String(error));
      ctx.deps.services.errorHandling.captureError(reportedError, {
        context: "page-interactions:save-outbox-replay",
        errorClass: "yellow",
      });
    }
  }
  if (queuedRequests.length > 0) {
    ctx.events.emitDetached({ type: "queuedSavesReplayed" });
  }
}

export function replayQueuedSaveRequestsAndReport(
  ctx: Pick<OperationContext, "deps" | "events">,
): Promise<void> {
  return replayQueuedSaveRequestsOnce(ctx).catch((error) => {
    ctx.deps.services.errorHandling.captureError(
      error instanceof Error ? error : new Error(String(error)),
      {
        context: "page-interactions:save-outbox-replay",
        errorClass: "yellow",
      },
    );
  });
}
