import { Effect } from "effect";
import {
  isUuidString,
  type FunctionHandlerDeps,
  type ProcessQueuedSaveContentBulkImportItemInput,
  type ProcessQueuedSaveContentBulkImportItemOutput,
} from "./save-content-entity-shared";

import type { SaveContentEntityWithProcessingRequestOperation } from "../logic/types";

export function processQueuedSaveContentBulkImportItemCommand(
  input: ProcessQueuedSaveContentBulkImportItemInput,
  deps: FunctionHandlerDeps,
  saveContentEntityWithProcessingRequest: SaveContentEntityWithProcessingRequestOperation,
): Effect.Effect<ProcessQueuedSaveContentBulkImportItemOutput, unknown> {
  return Effect.gen(function* () {
    if (!isUuidString(input.processingRequestId)) {
      return yield* Effect.fail(
        new Error("processingRequestId must be a valid UUID"),
      );
    }

    const claimUserId = deps.isServiceRequest ? undefined : deps.userId;
    if (claimUserId === null) {
      return yield* Effect.fail(new Error("Authentication required"));
    }

    const result =
      yield* deps.pageInteractionsRuntimeWorkflow.processQueuedSaveContentBulkImportItem(
        {
          deps,
          itemRequestId: input.processingRequestId,
          claimUserId,
          resume: input.resume === true,
          saveContentEntityWithProcessingRequest,
        },
      );

    if (result.parentRequestId) {
      yield* deps.pageInteractionsRuntimeWorkflow.refreshSaveContentBulkImportParent(
        {
          deps,
          parentRequestId: result.parentRequestId,
        },
      );
    }

    return { ok: true, ...result };
  });
}
