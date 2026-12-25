import type { Effect } from "effect";
import {
  requestWorkerRun,
  type WorkerRunRequestError,
} from "../../core/utils/request-worker-run";
import type {
  SaveContentBulkImportRunnerServiceInterface,
  SaveContentBulkImportRunnerTriggerInput,
} from "./types";

export class HttpSaveContentBulkImportRunnerService implements SaveContentBulkImportRunnerServiceInterface {
  constructor(
    private readonly deps: {
      serviceUrl: string;
      authToken?: string;
    },
  ) {}

  trigger(
    input: SaveContentBulkImportRunnerTriggerInput,
  ): Effect.Effect<void, WorkerRunRequestError> {
    return requestWorkerRun({
      serviceUrl: this.deps.serviceUrl,
      authToken: this.deps.authToken,
      runnerName: "save-content-bulk-import",
      payload: input,
    });
  }
}
