import type {
  ProcessVoiceInputRequest,
  ProcessVoiceInputResult,
} from "@app/common/features/voice-input/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";

export const processVoiceInputOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function processVoiceInputFunction(
  input: ProcessVoiceInputRequest,
  deps: FunctionHandlerDeps,
): Promise<ProcessVoiceInputResult> {
  return runBoundaryEffect(
    deps.voiceInputWorkflow.processVoiceInput(input, deps.userId),
  );
}
