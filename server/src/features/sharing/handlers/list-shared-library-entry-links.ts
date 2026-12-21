import type {
  ListSharedLibraryEntryLinksInput,
  ListSharedLibraryEntryLinksOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { SharingLogic } from "../logic/sharing-logic";

export const listSharedLibraryEntryLinksOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function listSharedLibraryEntryLinks(
  input: ListSharedLibraryEntryLinksInput,
  deps: FunctionHandlerDeps,
): Promise<ListSharedLibraryEntryLinksOutput> {
  return new SharingLogic(deps).listSharedLibraryEntryLinks(input);
}
