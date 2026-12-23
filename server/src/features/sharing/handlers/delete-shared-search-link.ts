import type {
  DeleteSharedSearchLinkInput,
  DeleteSharedSearchLinkOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const deleteSharedSearchLinkOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function deleteSharedSearchLink(
  input: DeleteSharedSearchLinkInput,
  deps: FunctionHandlerDeps,
): Promise<DeleteSharedSearchLinkOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.deleteSharedSearchLink(input);
}
