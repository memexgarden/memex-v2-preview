import type {
  GetCurrentUserSettingsInput,
  GetCurrentUserSettingsOutput,
} from "@app/common/features/users/cloud-functions/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { CurrentUserSettingsLogic } from "../logic/current-user-settings-logic";

export const getCurrentUserSettingsOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  requiresAuth: true,
};

export async function getCurrentUserSettings(
  _input: GetCurrentUserSettingsInput,
  deps: FunctionHandlerDeps,
): Promise<GetCurrentUserSettingsOutput> {
  if (!deps.userId) {
    throw new Error("User must be authenticated");
  }

  const settings = await new CurrentUserSettingsLogic({
    storage: deps.storage,
    services: deps.services,
    mcpRuntimeWorkflow: deps.mcpRuntimeWorkflow,
  }).execute(deps.userId);
  return { settings };
}
