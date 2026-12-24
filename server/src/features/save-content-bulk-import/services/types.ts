import type { Effect } from "effect";

export type SaveContentBulkImportItemOutcome = {
  /** False when the item is finished or in progress. */
  started: boolean;
  failed: boolean;
};

export interface SaveContentBulkImportWorkerServiceInterface {
  saveItem(input: {
    itemRequestId: string;
    resume: boolean;
  }): Effect.Effect<SaveContentBulkImportItemOutcome, unknown>;
}

export class SaveFunctionUnavailableError extends Error {
  readonly name = "SaveFunctionUnavailableError";
}
