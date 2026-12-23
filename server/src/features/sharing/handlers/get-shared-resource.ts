import type {
  GetSharedResourceInput,
  GetSharedResourceOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const getSharedResourceOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};

export async function getSharedResource(
  input: GetSharedResourceInput,
  deps: FunctionHandlerDeps,
): Promise<GetSharedResourceOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.getSharedResource(input);
}
