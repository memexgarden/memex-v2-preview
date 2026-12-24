import { Effect } from "effect";
import type {
  CompleteOnboardingInput,
  CompleteOnboardingOutput,
} from "@app/common/features/onboarding/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export function completeOnboarding(
  _input: CompleteOnboardingInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<CompleteOnboardingOutput, unknown> {
  const { userId } = deps;
  if (!userId) {
    return Effect.fail(new Error("Authentication required"));
  }

  return deps.onboardingWorkflow.complete(userId);
}

export const completeOnboardingOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
