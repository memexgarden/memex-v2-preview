import type {
  ExecuteSharedSearchInput,
  ExecuteSharedSearchOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const executeSharedSearchOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};

export async function executeSharedSearch(
  input: ExecuteSharedSearchInput,
  deps: FunctionHandlerDeps,
): Promise<ExecuteSharedSearchOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.executeSharedSearch(input);
}
