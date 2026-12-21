import type {
  DeleteSharedLibraryEntryLinkInput,
  DeleteSharedLibraryEntryLinkOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const deleteSharedLibraryEntryLinkOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function deleteSharedLibraryEntryLink(
  input: DeleteSharedLibraryEntryLinkInput,
  deps: FunctionHandlerDeps,
): Promise<DeleteSharedLibraryEntryLinkOutput> {
  return new SharingLogic(deps).deleteSharedLibraryEntryLink(input);
}
