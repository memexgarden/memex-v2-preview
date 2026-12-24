import type { Effect } from "effect";
import type {
  ProcessVoiceInputRequest,
  ProcessVoiceInputResult,
} from "@app/common/features/voice-input/types";

export interface VoiceInputWorkflow {
  processVoiceInput(
    input: ProcessVoiceInputRequest,
    userId: string | null,
  ): Effect.Effect<ProcessVoiceInputResult, unknown>;
}
