import type {
  UpdateSharedSearchLinkMetadataInput,
  UpdateSharedSearchLinkMetadataOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const updateSharedSearchLinkMetadataOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function updateSharedSearchLinkMetadata(
  input: UpdateSharedSearchLinkMetadataInput,
  deps: FunctionHandlerDeps,
): Promise<UpdateSharedSearchLinkMetadataOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.updateSharedSearchLinkMetadata(input);
}
