import { requestWorkerRun } from "../../core/utils/request-worker-run";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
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

  async trigger(input: SaveContentBulkImportRunnerTriggerInput): Promise<void> {
    await runBoundaryEffect(
      requestWorkerRun({
        serviceUrl: this.deps.serviceUrl,
        authToken: this.deps.authToken,
        runnerName: "save-content-bulk-import",
        payload: input,
      }),
    );
  }
}
