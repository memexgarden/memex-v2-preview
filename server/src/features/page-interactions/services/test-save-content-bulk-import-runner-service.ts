import type {
  SaveContentBulkImportRunnerServiceInterface,
  SaveContentBulkImportRunnerTriggerInput,
} from "./types";

export class TestSaveContentBulkImportRunnerService implements SaveContentBulkImportRunnerServiceInterface {
  readonly triggers: SaveContentBulkImportRunnerTriggerInput[] = [];

  async trigger(
    input: SaveContentBulkImportRunnerTriggerInput = {},
  ): Promise<void> {
    this.triggers.push(input);
  }
}
