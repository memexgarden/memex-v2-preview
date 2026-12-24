import {
  isUuidString,
  type FunctionHandlerDeps,
  type ProcessQueuedSaveContentBulkImportItemInput,
  type ProcessQueuedSaveContentBulkImportItemOutput,
} from "./save-content-entity-shared";

import type { SaveContentEntityWithProcessingRequestOperation } from "../logic/types";

export async function processQueuedSaveContentBulkImportItemCommand(
  input: ProcessQueuedSaveContentBulkImportItemInput,
  deps: FunctionHandlerDeps,
  saveContentEntityWithProcessingRequest: SaveContentEntityWithProcessingRequestOperation,
): Promise<ProcessQueuedSaveContentBulkImportItemOutput> {
  if (!isUuidString(input.processingRequestId)) {
    throw new Error("processingRequestId must be a valid UUID");
  }

  const claimUserId = deps.isServiceRequest ? undefined : deps.userId;
  if (claimUserId === null) {
    throw new Error("Authentication required");
  }

  const result =
    await deps.pageInteractionsRuntimeWorkflow.processQueuedSaveContentBulkImportItem(
      {
        deps,
        itemRequestId: input.processingRequestId,
        claimUserId,
        resume: input.resume === true,
        saveContentEntityWithProcessingRequest,
      },
    );

  if (result.parentRequestId) {
    await deps.pageInteractionsRuntimeWorkflow.refreshSaveContentBulkImportParent(
      {
        deps,
        parentRequestId: result.parentRequestId,
      },
    );
  }

  return { ok: true, ...result };
}
