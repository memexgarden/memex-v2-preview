import { requestWorkerRun } from "../../core/utils/request-worker-run";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type {
  AutoTaggingBackfillRunnerServiceInterface,
  AutoTaggingBackfillRunnerTriggerInput,
} from "../types";

export class AutoTaggingBackfillRunnerService implements AutoTaggingBackfillRunnerServiceInterface {
  constructor(
    private readonly deps: { serviceUrl?: string; authToken?: string },
  ) {}

  async trigger(input: AutoTaggingBackfillRunnerTriggerInput): Promise<void> {
    await runBoundaryEffect(
      requestWorkerRun({
        serviceUrl: this.deps.serviceUrl,
        authToken: this.deps.authToken,
        runnerName: "auto-tagging-backfill",
        payload: input,
      }),
    );
  }
}
