import { Effect } from "effect";
import { getErrorMessage } from "../../core/utils/error-message";
import type { SaveBatchProcessingOperations } from "../logic/types";
import {
  SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
  type FunctionHandlerDeps,
} from "./save-content-entity-shared";

/**
 * Hands the import to the workers. When they stay unreachable, the import and
 * its items end as failed, because nothing else starts them.
 */
export function triggerSaveContentBulkImportRunner(params: {
  deps: {
    storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
    services: Pick<
      FunctionHandlerDeps["services"],
      "backendSentry" | "saveContentBulkImportRunner"
    >;
  };
  parentRequestId: string;
  failStage: SaveBatchProcessingOperations["failStage"];
}): Effect.Effect<void, unknown> {
  const { deps, parentRequestId } = params;
  return Effect.tryPromise({
    try: () =>
      deps.services.saveContentBulkImportRunner.trigger({ parentRequestId }),
    catch: (error) => error,
  }).pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        deps.services.backendSentry.captureException(error, {
          context: "save-content-bulk-import:trigger",
          extras: { parentRequestId },
        });
        const message = yield* Effect.promise(() => getErrorMessage(error));
        yield* deps.storage.pageInteractions.failQueuedBulkImportItems({
          parentRequestId,
          source: SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
          message,
        });
        yield* Effect.tryPromise({
          try: () => params.failStage({ requestId: parentRequestId, error }),
          catch: (failure) => failure,
        });
      }),
    ),
  );
}
