import { Effect } from "effect";
import type {
  SaveContentBulkImportRunnerServiceInterface,
  SaveContentBulkImportRunnerTriggerInput,
} from "./types";

export class TestSaveContentBulkImportRunnerService implements SaveContentBulkImportRunnerServiceInterface {
  readonly triggers: SaveContentBulkImportRunnerTriggerInput[] = [];

  trigger(input: SaveContentBulkImportRunnerTriggerInput): Effect.Effect<void> {
    return Effect.sync(() => {
      this.triggers.push(input);
    });
  }
}
