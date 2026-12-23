import type {
  MediaTranscriptionRunnerServiceInterface,
  MediaTranscriptionRunnerTriggerInput,
} from "./types";

export class TestMediaTranscriptionRunnerService implements MediaTranscriptionRunnerServiceInterface {
  readonly triggers: MediaTranscriptionRunnerTriggerInput[] = [];

  async trigger(
    input: MediaTranscriptionRunnerTriggerInput = {},
  ): Promise<void> {
    this.triggers.push(input);
  }
}
