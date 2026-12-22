import type {
  DeleteVisitedSharedSearchLinkInput,
  DeleteVisitedSharedSearchLinkOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const deleteVisitedSharedSearchLinkOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function deleteVisitedSharedSearchLink(
  input: DeleteVisitedSharedSearchLinkInput,
  deps: FunctionHandlerDeps,
): Promise<DeleteVisitedSharedSearchLinkOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.deleteVisitedSharedSearchLink(input);
}
