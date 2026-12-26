import { runHandlerEffect } from "~/features/core/handlers/handler-effect";
import type {
  EnsureSharedLibraryEntryLinkInput,
  EnsureSharedLibraryEntryLinkOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { agentRuntimeServiceAuth } from "~/features/core/handlers/agent-runtime-service-auth";

export const ensureSharedLibraryEntryLinkOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  serviceAuth: agentRuntimeServiceAuth,
};

export async function ensureSharedLibraryEntryLink(
  input: EnsureSharedLibraryEntryLinkInput,
  deps: FunctionHandlerDeps,
): Promise<EnsureSharedLibraryEntryLinkOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return runHandlerEffect(sharing.ensureSharedLibraryEntryLink(input));
}
