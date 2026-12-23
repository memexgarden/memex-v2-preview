import type { DeleteUserAccountInput, DeleteUserAccountOutput } from "./types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const deleteUserAccountOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
};

export async function deleteUserAccount(
  _input: DeleteUserAccountInput,
  deps: FunctionHandlerDeps,
): Promise<DeleteUserAccountOutput> {
  return deps.usersWorkflow.deleteUserAccount.execute(deps.userId);
}
