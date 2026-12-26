import { Effect } from "effect";
import type {
  MediaTranscriptionRunnerServiceInterface,
  MediaTranscriptionRunnerTriggerInput,
} from "./types";

export class TestMediaTranscriptionRunnerService implements MediaTranscriptionRunnerServiceInterface {
  readonly triggers: MediaTranscriptionRunnerTriggerInput[] = [];

  trigger(input: MediaTranscriptionRunnerTriggerInput): Effect.Effect<void> {
    return Effect.sync(() => {
      this.triggers.push(input);
    });
  }
}
