import { runHandlerEffect } from "~/features/core/handlers/handler-effect";
import type {
  ListSharedLibraryEntryLinksInput,
  ListSharedLibraryEntryLinksOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const listSharedLibraryEntryLinksOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  cancelOnDisconnect: true,
};

export async function listSharedLibraryEntryLinks(
  input: ListSharedLibraryEntryLinksInput,
  deps: FunctionHandlerDeps,
): Promise<ListSharedLibraryEntryLinksOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return runHandlerEffect(
    sharing.listSharedLibraryEntryLinks(input),
    deps.request,
  );
}
