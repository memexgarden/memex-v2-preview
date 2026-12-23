import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import type { InitializeUserOutput, InitializeUserPayload } from "../types";
import { getMemexCorsAllowedOrigins } from "../../core/utils/web-app-origin";

export const initializeUserOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
  oauthExposure: false,
  cors: {
    allowedOrigins: getMemexCorsAllowedOrigins(),
    allowCredentials: true,
  },
};

export async function initializeUser(
  payload: InitializeUserPayload | undefined,
  deps: FunctionHandlerDeps,
): Promise<InitializeUserOutput | Response> {
  const auth = await deps.authWorkflow.createLogic(deps);
  return auth.initializeUser(payload);
}
