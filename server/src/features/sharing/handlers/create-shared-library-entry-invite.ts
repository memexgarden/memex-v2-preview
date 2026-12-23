import type {
  CreateSharedLibraryEntryInviteInput,
  CreateSharedLibraryEntryInviteOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const createSharedLibraryEntryInviteOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function createSharedLibraryEntryInvite(
  input: CreateSharedLibraryEntryInviteInput,
  deps: FunctionHandlerDeps,
): Promise<CreateSharedLibraryEntryInviteOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return sharing.createSharedLibraryEntryInvite(input);
}
