import type {
  GetCurrentUserSettingsInput,
  GetCurrentUserSettingsOutput,
} from "@app/common/features/users/handlers/types";
import { runHandlerEffect } from "~/features/core/handlers/handler-effect";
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
  const settings = await runHandlerEffect(
    currentSettings.execute(deps.userId),
    deps.request,
  );
  return { settings };
}
