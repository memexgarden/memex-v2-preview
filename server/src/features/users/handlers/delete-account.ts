import type { Effect } from "effect";
import type { DeleteUserAccountInput, DeleteUserAccountOutput } from "./types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const deleteUserAccountOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
};

export function deleteUserAccount(
  _input: DeleteUserAccountInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<DeleteUserAccountOutput, unknown> {
  return deps.usersWorkflow.deleteUserAccount.execute(deps.userId);
}
