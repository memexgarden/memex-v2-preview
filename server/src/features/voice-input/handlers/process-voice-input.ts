import type { Effect } from "effect";
import type {
  ProcessVoiceInputRequest,
  ProcessVoiceInputResult,
} from "@app/common/features/voice-input/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export const processVoiceInputOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export function processVoiceInputFunction(
  input: ProcessVoiceInputRequest,
  deps: FunctionHandlerDeps,
): Effect.Effect<ProcessVoiceInputResult, unknown> {
  return deps.voiceInputWorkflow.processVoiceInput(input, deps.userId);
}
