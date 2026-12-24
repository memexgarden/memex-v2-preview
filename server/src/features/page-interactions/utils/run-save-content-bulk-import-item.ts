import { Effect } from "effect";
import { getContentProcessingOwnershipKey } from "~/features/core/utils/content-processing-ownership";
import { assertQueuedSaveContentPayload } from "~/features/core/utils/assert-queued-save-content-payload";
import { withForcedRetryProcessing } from "~/features/core/utils/with-forced-retry-processing";
import type {
  SaveBatchProcessingOperations,
  SaveQueuedItem,
} from "../logic/types";
import {
  SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
  type FunctionHandlerDeps,
} from "./save-content-entity-shared";

// An item that takes its process down must not run at every start.
const MAX_ITEM_RUNS = 3;

export interface SaveContentBulkImportItemRun {
  itemRequestId: string;
  claimUserId?: string;
  resume: boolean;
  failStage: SaveBatchProcessingOperations["failStage"];
  saveContentEntityWithProcessingRequest: SaveQueuedItem;
}

export interface SaveContentBulkImportItemResult {
  started: boolean;
  failed: boolean;
  parentRequestId?: string;
}

type ItemRunDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "contentProcessing">;
  services: Pick<FunctionHandlerDeps["services"], "workOwnership">;
};

const NOT_STARTED: SaveContentBulkImportItemResult = {
  started: false,
  failed: false,
};

function attempt<A>(work: () => Promise<A>): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: work, catch: (error) => error });
}

/** Saves one item of an import, unless it is finished or in progress. */
export function runSaveContentBulkImportItem(
  deps: ItemRunDeps,
  params: SaveContentBulkImportItemRun,
): Effect.Effect<SaveContentBulkImportItemResult, unknown> {
  const { workOwnership } = deps.services;
  const key = getContentProcessingOwnershipKey(params.itemRequestId);
  const work = startItem(deps, params);
  if (!params.resume) return workOwnership.hold(key, work);
  return workOwnership
    .runIfFree(key, work)
    .pipe(Effect.map((owned) => (owned.acquired ? owned.result : NOT_STARTED)));
}

function startItem(
  { storage }: ItemRunDeps,
  params: SaveContentBulkImportItemRun,
): Effect.Effect<SaveContentBulkImportItemResult, unknown> {
  return Effect.gen(function* () {
    const row = yield* attempt(() =>
      storage.contentProcessing.loadRequest(params.itemRequestId),
    );
    if (
      !row ||
      row.source !== SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE ||
      (params.claimUserId !== undefined && row.user_id !== params.claimUserId)
    ) {
      return NOT_STARTED;
    }
    // Only a resumed call may take over an item that an earlier call started.
    const canStart =
      row.overall_status === "queued" ||
      (params.resume &&
        row.overall_status === "running" &&
        row.fetch_status === "running");
    if (!canStart) return NOT_STARTED;

    const parentRequestId = row.parent_request_id ?? undefined;
    const fail = (error: unknown) =>
      attempt(() => params.failStage({ requestId: row.id, error })).pipe(
        Effect.as({ started: true, failed: true, parentRequestId }),
      );
    if (params.resume && row.fetch_attempts >= MAX_ITEM_RUNS) {
      return yield* fail(
        new Error(
          `The import of this item stopped without finishing in ${row.fetch_attempts} runs`,
        ),
      );
    }

    const isStarted = yield* attempt(() =>
      storage.contentProcessing.updateRequestIfUnchanged({
        requestId: row.id,
        updatedAt: row.updated_at,
        patch: {
          current_stage: "fetch",
          overall_status: "running",
          fetch_status: "running",
          fetch_attempts: row.fetch_attempts + 1,
          fetch_error: null,
          fetch_started_at: new Date().toISOString(),
          fetch_finished_at: null,
          last_error_stage: null,
          last_error_message: null,
        },
      }),
    );
    if (!isStarted) return NOT_STARTED;

    return yield* attempt(async () => {
      assertQueuedSaveContentPayload(row.original_payload);
      await params.saveContentEntityWithProcessingRequest({
        payload: withForcedRetryProcessing(row.original_payload),
        userId: row.user_id,
        processingRequestId: row.id,
      });
    }).pipe(
      Effect.as({ started: true, failed: false, parentRequestId }),
      Effect.catch(fail),
    );
  });
}
