import type {
  CreateSharedSearchScopeInput,
  CreateSharedSearchScopeOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerOptions,
  FunctionHandlerDeps,
} from "~/features/core/handlers/types";

export const createSharedSearchScopeOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function createSharedSearchScope(
  input: CreateSharedSearchScopeInput,
  deps: FunctionHandlerDeps,
): Promise<CreateSharedSearchScopeOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.createSharedSearchScope(input);
}
