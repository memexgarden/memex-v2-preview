import type {
  DeleteSharedLibraryEntryLinkInput,
  DeleteSharedLibraryEntryLinkOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const deleteSharedLibraryEntryLinkOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function deleteSharedLibraryEntryLink(
  input: DeleteSharedLibraryEntryLinkInput,
  deps: FunctionHandlerDeps,
): Promise<DeleteSharedLibraryEntryLinkOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.deleteSharedLibraryEntryLink(input);
}
