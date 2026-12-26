import type { Effect } from "effect";

export type SaveContentBulkImportItemOutcome = {
  /** False when the item is finished or in progress. */
  started: boolean;
  failed: boolean;
};

export interface SaveContentBulkImportWorkerServiceInterface {
  /** Fails with `SaveFunctionUnavailableError` when a later try can work. */
  saveItem(input: {
    itemRequestId: string;
    resume: boolean;
  }): Effect.Effect<SaveContentBulkImportItemOutcome, Error>;
}

export class SaveFunctionUnavailableError extends Error {
  readonly name = "SaveFunctionUnavailableError";
}
