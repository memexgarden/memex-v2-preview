import { Effect } from "effect";
import {
  contentPayloadForItem,
  isWebSnapshot,
  prepareContentPayloadForItem,
  stageRequestSeed,
  stagingBatches,
} from "./content-payload";
import type { SaveContentItemInput } from "@app/common/features/page-interactions/handlers/types";
import type { MemexV1ProjectedContent, MemexV1Projection } from "./contracts";
import { earliestContentItems } from "./memex-v1-migration-worker-helpers";
import { getMigrationErrorMessage } from "./migration-error-message";
import {
  isContentProcessingPending,
  saveMigrationItem,
} from "./migration-item-save";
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
import { confirmRunActive, MigrationStoppedError } from "./migration-run-state";
import { saveWithProgress } from "./save-progress";
import { isRetryableSaveDatabaseError, saveWithLockRetry } from "./save-retry";
import { createSaveWork, type SaveWork } from "./save-work";

const MEMEX_V1_CONTENT_CONCURRENCY = 200;

function stageContentRequests(
  context: Pick<
    MigrationWorkerContext,
    | "db"
    | "source"
    | "contentPipeline"
    | "progressStorage"
    | "backendSentry"
    | "createFunctionDeps"
    | "progress"
    | "activity"
  >,
  {
    run,
    items,
  }: {
    run: MigrationRun;
    items: MemexV1ProjectedContent[];
  },
) {
  return Effect.gen(function* () {
    const deps = context.createFunctionDeps(run.destination_user_id);
    for (const { batch } of stagingBatches(items)) {
      const seeds = yield* Effect.forEach(
        batch,
        (item) => {
          const prepare =
            context.progress.completedContent.has(item.contentId) ||
            !isWebSnapshot(item)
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
      yield* context.progressStorage.seedRequests(seeds.flat());
      yield* confirmRunActive(context, run.id);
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
    | "activity"
  >,
  {
    run,
    projection,
    options = {},
  }: {
    run: MigrationRun;
    projection: MemexV1Projection;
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
    const shouldPersistProgress = options.persistProgress === true;
    if (shouldPersistProgress) {
      yield* stageContentRequests(context, {
        run,
        items: contentItems,
      });
      for (const itemId of options.forceItemIds ?? []) {
        context.progress.itemFailures.delete(itemId);
      }
    }
    let pendingError: Error | null = null;
    let deferredItems = 0;
    const saveItem = (
      item: MemexV1ProjectedContent,
      savePayload: SaveContentItemInput,
      { deps, settled }: SaveWork,
    ) => {
      const forced = options.forceItemIds?.has(item.contentId);
      return saveWithLockRetry(
        saveMigrationItem(context, {
          run,
          itemId: item.contentId,
          kind: "content",
          payload: savePayload,
          deps,
          durable: shouldPersistProgress,
          reprocess: forced,
          resumeProcessing: !forced,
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
      ).pipe(Effect.ensuring(settled));
    };
    /** Reads what the save needs. A stop can cut this part. */
    const prepareItem = (item: MemexV1ProjectedContent, { deps }: SaveWork) =>
      prepareContentPayloadForItem({
        source: context.source,
        requestId: context.progress.requests.get(item.contentId)?.id,
        run,
        item,
        deps,
      });
    // The end of a save and its entry in the progress belong together, so
    // that a stop does not leave a saved item to be imported again.
    const importItem = (item: MemexV1ProjectedContent) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          if (context.activity.stopped) return;
          const work = createSaveWork(context, run.destination_user_id);
          const payload = yield* restore(prepareItem(item, work));
          const contentId = yield* saveItem(item, payload, work);
          resolvedContentIds.set(item.contentId, contentId);
          context.progress.itemFailures.delete(item.contentId);
          checkpointItem(context, item.contentId, null, contentId);
        }).pipe(
          Effect.catch((error) => {
            if (error instanceof MigrationStoppedError) return Effect.void;
            if (isContentProcessingPending(error)) {
              pendingError = error;
              deferredItems += 1;
              return Effect.void;
            }
            if (!options.continueOnError) return Effect.fail(error);
            recordItemFailure(context, run, item.contentId, error);
            return Effect.void;
          }),
        ),
      );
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
            context.activity.stopped
              ? Effect.fail(context.activity.stopped)
              : persistProgress(context, run.id),
          )
        : undefined,
      save: importItem,
    });
    if (context.activity.stopped)
      return yield* Effect.fail(context.activity.stopped);
    yield* confirmRunActive(context, run.id);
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
