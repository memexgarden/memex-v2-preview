import type {
  CreateSharedLibraryEntryInviteInput,
  CreateSharedLibraryEntryInviteOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const createSharedLibraryEntryInviteOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function createSharedLibraryEntryInvite(
  input: CreateSharedLibraryEntryInviteInput,
  deps: FunctionHandlerDeps,
): Promise<CreateSharedLibraryEntryInviteOutput> {
  return new SharingLogic(deps).createSharedLibraryEntryInvite(input);
}
