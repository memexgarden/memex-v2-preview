import type { Effect } from "effect";
import { requestWorkerRun } from "../../core/utils/request-worker-run";
import type {
  AutoTaggingBackfillRunnerServiceInterface,
  AutoTaggingBackfillRunnerTriggerInput,
} from "../types";

export class AutoTaggingBackfillRunnerService implements AutoTaggingBackfillRunnerServiceInterface {
  constructor(
    private readonly deps: { serviceUrl?: string; authToken?: string },
  ) {}

  trigger(
    input: AutoTaggingBackfillRunnerTriggerInput,
  ): Effect.Effect<void, unknown> {
    return requestWorkerRun({
      serviceUrl: this.deps.serviceUrl,
      authToken: this.deps.authToken,
      runnerName: "auto-tagging-backfill",
      payload: input,
    });
  }
}
