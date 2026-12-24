import type { Effect } from "effect";
import type {
  UpdateUserProfileInput,
  UpdateUserProfileOutput,
} from "@app/common/features/users/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const updateUserProfileOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export function updateUserProfile(
  input: UpdateUserProfileInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<UpdateUserProfileOutput, unknown> {
  return deps.usersWorkflow.updateUserProfile.execute({
    input,
    userId: deps.userId,
  });
}
