import type {
  UpdateSharedLibraryEntryLinkMetadataInput,
  UpdateSharedLibraryEntryLinkMetadataOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const updateSharedLibraryEntryLinkMetadataOptions: FunctionHandlerOptions =
  {
    requiresAuth: true,
  };

export async function updateSharedLibraryEntryLinkMetadata(
  input: UpdateSharedLibraryEntryLinkMetadataInput,
  deps: FunctionHandlerDeps,
): Promise<UpdateSharedLibraryEntryLinkMetadataOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.updateSharedLibraryEntryLinkMetadata(input);
}
