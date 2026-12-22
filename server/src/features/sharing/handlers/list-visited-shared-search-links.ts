import type {
  ListVisitedSharedSearchLinksInput,
  ListVisitedSharedSearchLinksOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const listVisitedSharedSearchLinksOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function listVisitedSharedSearchLinks(
  input: ListVisitedSharedSearchLinksInput,
  deps: FunctionHandlerDeps,
): Promise<ListVisitedSharedSearchLinksOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.listVisitedSharedSearchLinks(input);
}
