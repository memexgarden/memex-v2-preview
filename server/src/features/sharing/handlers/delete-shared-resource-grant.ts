import type {
  DeleteSharedResourceGrantInput,
  DeleteSharedResourceGrantOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const deleteSharedResourceGrantOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function deleteSharedResourceGrant(
  input: DeleteSharedResourceGrantInput,
  deps: FunctionHandlerDeps,
): Promise<DeleteSharedResourceGrantOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.deleteSharedResourceGrant(input);
}
