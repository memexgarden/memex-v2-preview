import type {
  UpdateSharedLibraryEntryLinkPermissionInput,
  UpdateSharedLibraryEntryLinkPermissionOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { agentRuntimeServiceAuth } from "~/features/core/handlers/agent-runtime-service-auth";
import { SharingLogic } from "../logic/sharing-logic";

export const updateSharedLibraryEntryLinkPermissionOptions: FunctionHandlerOptions =
  {
    requiresAuth: true,
    serviceAuth: agentRuntimeServiceAuth,
  };

export async function updateSharedLibraryEntryLinkPermission(
  input: UpdateSharedLibraryEntryLinkPermissionInput,
  deps: FunctionHandlerDeps,
): Promise<UpdateSharedLibraryEntryLinkPermissionOutput> {
  return new SharingLogic(deps).updateSharedLibraryEntryLinkPermission(input);
}
