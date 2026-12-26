import type { Effect } from "effect";
import type {
  GetUserProfilesByIdsInput,
  GetUserProfilesByIdsOutput,
} from "@app/common/features/users/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const getUserProfilesByIdsOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  requiresAuth: false,
};

export function getUserProfilesByIds(
  input: GetUserProfilesByIdsInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<GetUserProfilesByIdsOutput, unknown> {
  return deps.usersWorkflow.getUserProfilesByIds.execute(input);
}
