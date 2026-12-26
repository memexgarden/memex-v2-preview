import { Effect } from "effect";
import type { NamedEntityIndexingRunnerServiceInterface } from "../types";

export class TestNamedEntityIndexingRunnerService implements NamedEntityIndexingRunnerServiceInterface {
  readonly startedJobIds: string[] = [];

  start(input: { jobId: string }): Effect.Effect<void, unknown> {
    return Effect.sync(() => {
      this.startedJobIds.push(input.jobId);
    });
  }
}
