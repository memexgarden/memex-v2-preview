import type {
  ListSharedSearchLinksInput,
  ListSharedSearchLinksOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const listSharedSearchLinksOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function listSharedSearchLinks(
  input: ListSharedSearchLinksInput,
  deps: FunctionHandlerDeps,
): Promise<ListSharedSearchLinksOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.listSharedSearchLinks(input);
}
