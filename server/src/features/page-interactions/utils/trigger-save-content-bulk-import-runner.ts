import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { getErrorMessage } from "../../core/utils/error-message";
import type { SaveBatchProcessingOperations } from "../logic/types";
import {
  SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
  type FunctionHandlerDeps,
} from "./save-content-entity-shared";

type BulkImportParams = {
  deps: {
    storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
    services: Pick<
      FunctionHandlerDeps["services"],
      "backendSentry" | "saveContentBulkImportRunner"
    >;
  };
  parentRequestId: string;
  failStage: SaveBatchProcessingOperations["failStage"];
};

/** Ends an import and its queued items as failed, when nothing starts them. */
export function failSaveContentBulkImport(
  params: BulkImportParams & { error: unknown },
): Effect.Effect<void, unknown> {
  const { deps, parentRequestId, error } = params;
  return Effect.gen(function* () {
    const message = yield* Effect.promise(() => getErrorMessage(error));
    yield* deps.storage.pageInteractions.failQueuedBulkImportItems({
      parentRequestId,
      source: SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
      message,
    });
    yield* attempt(() =>
      params.failStage({ requestId: parentRequestId, error }),
    );
  });
}

/**
 * Hands the import to the workers. When they stay unreachable, the import and
 * its items end as failed, because nothing else starts them.
 */
export function triggerSaveContentBulkImportRunner(
  params: BulkImportParams,
): Effect.Effect<void, unknown> {
  const { deps, parentRequestId } = params;
  const { saveContentBulkImportRunner } = deps.services;
  return saveContentBulkImportRunner.trigger({ parentRequestId }).pipe(
    Effect.catch((error) => {
      deps.services.backendSentry.captureException(error, {
        context: "save-content-bulk-import:trigger",
        extras: { parentRequestId },
      });
      return failSaveContentBulkImport({ ...params, error });
    }),
  );
}
