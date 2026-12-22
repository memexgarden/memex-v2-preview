import type {
  UpdateVisitedSharedSearchLinkAliasInput,
  UpdateVisitedSharedSearchLinkAliasOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const updateVisitedSharedSearchLinkAliasOptions: FunctionHandlerOptions =
  {
    requiresAuth: true,
  };

export async function updateVisitedSharedSearchLinkAlias(
  input: UpdateVisitedSharedSearchLinkAliasInput,
  deps: FunctionHandlerDeps,
): Promise<UpdateVisitedSharedSearchLinkAliasOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.updateVisitedSharedSearchLinkAlias(input);
}
