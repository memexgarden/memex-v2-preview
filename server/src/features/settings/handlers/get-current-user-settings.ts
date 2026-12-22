import type {
  GetCurrentUserSettingsInput,
  GetCurrentUserSettingsOutput,
} from "@app/common/features/users/cloud-functions/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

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

  const currentSettings =
    await deps.currentUserSettingsWorkflow.createLogic(deps);
  const settings = await currentSettings.execute(deps.userId);
  return { settings };
}
