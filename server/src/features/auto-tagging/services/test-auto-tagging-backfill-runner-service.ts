import type {
  AutoTaggingBackfillRunnerServiceInterface,
  AutoTaggingBackfillRunnerTriggerInput,
} from "../types";

export class TestAutoTaggingBackfillRunnerService implements AutoTaggingBackfillRunnerServiceInterface {
  readonly triggers: AutoTaggingBackfillRunnerTriggerInput[] = [];

  async trigger(
    input: AutoTaggingBackfillRunnerTriggerInput = {},
  ): Promise<void> {
    this.triggers.push(input);
  }
}
