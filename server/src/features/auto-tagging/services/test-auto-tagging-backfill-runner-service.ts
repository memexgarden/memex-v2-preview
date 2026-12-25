import { Effect } from "effect";
import type {
  AutoTaggingBackfillRunnerServiceInterface,
  AutoTaggingBackfillRunnerTriggerInput,
} from "../types";

export class TestAutoTaggingBackfillRunnerService implements AutoTaggingBackfillRunnerServiceInterface {
  readonly triggers: AutoTaggingBackfillRunnerTriggerInput[] = [];

  trigger(
    input: AutoTaggingBackfillRunnerTriggerInput,
  ): Effect.Effect<void, unknown> {
    return Effect.sync(() => {
      this.triggers.push(input);
    });
  }
}
