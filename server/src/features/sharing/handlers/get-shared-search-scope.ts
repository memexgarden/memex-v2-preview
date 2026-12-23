import type {
  GetSharedSearchScopeInput,
  GetSharedSearchScopeOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const getSharedSearchScopeOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};

export async function getSharedSearchScope(
  input: GetSharedSearchScopeInput,
  deps: FunctionHandlerDeps,
): Promise<GetSharedSearchScopeOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.getSharedSearchScope(input);
}
