import type {
  EnsureSharedLibraryEntryLinkInput,
  EnsureSharedLibraryEntryLinkOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { agentRuntimeServiceAuth } from "~/features/core/handlers/agent-runtime-service-auth";
import { SharingLogic } from "../logic/sharing-logic";

export const ensureSharedLibraryEntryLinkOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  serviceAuth: agentRuntimeServiceAuth,
};

export async function ensureSharedLibraryEntryLink(
  input: EnsureSharedLibraryEntryLinkInput,
  deps: FunctionHandlerDeps,
): Promise<EnsureSharedLibraryEntryLinkOutput> {
  return new SharingLogic(deps).ensureSharedLibraryEntryLink(input);
}
