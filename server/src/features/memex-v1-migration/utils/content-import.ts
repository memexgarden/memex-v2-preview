import { Effect, Result } from "effect";
import {
  contentPayloadForItem,
  isWebSnapshot,
  prepareContentPayloadForItem,
  stageRequestSeed,
  stagingBatches,
} from "./content-payload";
import type { MemexV1ProjectedContent, MemexV1Projection } from "./contracts";
import { earliestContentItems } from "./memex-v1-migration-worker-helpers";
import { getMigrationErrorMessage } from "./migration-error-message";
import {
  isContentProcessingPending,
  saveMigrationItem,
} from "./migration-item-save";
import { MigrationLeaseLostError, renewLease } from "./migration-lease";
import {
  checkpointItem,
  loadRequests,
  persistProgress,
  recordItemFailure,
} from "./migration-progress";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";
import { saveWithProgress } from "./save-progress";
import { isRetryableSaveDatabaseError, saveWithLockRetry } from "./save-retry";

const MEMEX_V1_CONTENT_CONCURRENCY = 200;

export function stageContentRequests(
  context: Pick<
    MigrationWorkerContext,
    | "db"
    | "source"
    | "contentPipeline"
    | "progressStorage"
    | "backendSentry"
    | "createFunctionDeps"
    | "progress"
    | "lease"
  >,
  {
    run,
    items,
    workerId,
    queued,
  }: {
    run: MigrationRun;
    items: MemexV1ProjectedContent[];
    workerId: string | null;
    queued: boolean;
  },
) {
  return Effect.gen(function* () {
    const deps = context.createFunctionDeps(run.destination_user_id);
    const queueBaseTimestamp = Date.now();
    for (const { batch, offset } of stagingBatches(items)) {
      const seeds = yield* Effect.forEach(
        batch,
        (item, index) => {
          const queueOrderTimestamp = queued
            ? queueBaseTimestamp + offset + index
            : undefined;
          const prepare =
            context.progress.completedContent.has(item.contentId) ||
            (!queued && !isWebSnapshot(item))
              ? Effect.succeed(contentPayloadForItem(item))
              : prepareContentPayloadForItem({
                  source: context.source,
                  requestId: context.progress.requests.get(item.contentId)?.id,
                  run,
                  item,
                  deps,
                });
          return stageRequestSeed(
            {
              run,
              item,
              queueOrderTimestamp,
              previousStatus: context.progress.requests.get(item.contentId)
                ?.overall_status,
            },
            prepare,
            (error) => {
              recordItemFailure(context, run, item.contentId, error);
              return getMigrationErrorMessage(error).slice(0, 500);
            },
          );
        },
        { concurrency: 8 },
      );
      yield* Effect.promise(() =>
        context.progressStorage.seedRequests(
          seeds.flat(),
          workerId ?? undefined,
        ),
      );
      if (workerId)
        yield* Effect.promise(() => renewLease(context, run.id, workerId));
    }
    yield* loadRequests(context, run.id);
  });
}

export function persistContent(
  context: Pick<
    MigrationWorkerContext,
    | "db"
    | "source"
    | "contentPipeline"
    | "progressStorage"
    | "backendContext"
    | "backendSentry"
    | "createFunctionDeps"
    | "progress"
    | "lease"
  >,
  {
    run,
    projection,
    workerId,
    options = {},
  }: {
    run: MigrationRun;
    projection: MemexV1Projection;
    workerId: string | null;
    options?: {
      continueOnError?: boolean;
      concurrency?: number;
      persistProgress?: boolean;
      forceItemIds?: ReadonlySet<string>;
    };
  },
) {
  return Effect.gen(function* () {
    const contentItems = earliestContentItems(projection.content);
    const concurrency = options.concurrency ?? MEMEX_V1_CONTENT_CONCURRENCY;
    const resolvedContentIds = context.progress.completedContent;
    const deps = context.createFunctionDeps(run.destination_user_id);
    const shouldPersistProgress = Boolean(workerId || options.persistProgress);
    if (shouldPersistProgress) {
      yield* stageContentRequests(context, {
        run,
        items: contentItems,
        workerId,
        queued: false,
      });
      for (const itemId of options.forceItemIds ?? []) {
        context.progress.itemFailures.delete(itemId);
      }
    }
    let pendingError: Error | null = null;
    let deferredItems = 0;
    const saveItem = (item: MemexV1ProjectedContent) =>
      Effect.gen(function* () {
        const savePayload = yield* prepareContentPayloadForItem({
          source: context.source,
          requestId: context.progress.requests.get(item.contentId)?.id,
          run,
          item,
          deps,
        });
        const forced = options.forceItemIds?.has(item.contentId);
        return yield* saveWithLockRetry(
          () =>
            saveMigrationItem(context, {
              run,
              itemId: item.contentId,
              kind: "content",
              payload: savePayload,
              deps,
              durable: shouldPersistProgress,
              reprocess: forced,
              waitForExistingProcessing: forced ? false : undefined,
            }),
          (attempt, delayMs) =>
            context.backendContext.services.logger.warn(
              "[user-data-migration-worker] retrying save after transient database timeout",
              {
                runId: run.id,
                itemId: item.contentId,
                url: savePayload.data.url,
                attempt,
                delayMs,
              },
            ),
        );
      });
    const pending = contentItems.filter(
      (item) =>
        (!resolvedContentIds.has(item.contentId) ||
          options.forceItemIds?.has(item.contentId)) &&
        (options.forceItemIds?.has(item.contentId) ||
          !context.progress.itemFailures.has(item.contentId) ||
          isRetryableSaveDatabaseError(
            context.progress.itemFailures.get(item.contentId),
          )),
    );
    yield* saveWithProgress({
      items: pending,
      concurrency,
      checkpoint: shouldPersistProgress
        ? Effect.suspend(() =>
            context.lease.error
              ? Effect.fail(context.lease.error)
              : Effect.promise(() => persistProgress(context, run.id)),
          )
        : undefined,
      save: (item) =>
        Effect.gen(function* () {
          if (context.lease.error) return;
          const result = yield* Effect.result(saveItem(item));
          if (Result.isSuccess(result)) {
            resolvedContentIds.set(item.contentId, result.success);
            context.progress.itemFailures.delete(item.contentId);
            checkpointItem(context, item.contentId, null, result.success);
            return;
          }
          const error = result.failure;
          if (error instanceof MigrationLeaseLostError) {
            context.lease.error = error;
            return;
          }
          if (isContentProcessingPending(error)) {
            pendingError = error;
            deferredItems += 1;
            return;
          }
          if (!workerId && !options.continueOnError)
            return yield* Effect.fail(error);
          recordItemFailure(context, run, item.contentId, error);
        }),
    });
    if (context.lease.error) return yield* Effect.fail(context.lease.error);
    yield* Effect.promise(() => renewLease(context, run.id, workerId));
    if (pendingError) {
      context.backendContext.services.logger.warn(
        "[user-data-migration-worker] deferred pending content",
        {
          runId: run.id,
          deferredItems,
          resolvedItems: resolvedContentIds.size,
        },
      );
      return yield* Effect.fail(pendingError);
    }
    return resolvedContentIds;
  });
}
