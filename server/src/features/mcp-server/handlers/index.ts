import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";

export async function mcpServer(
  payload: unknown,
  deps: FunctionHandlerDeps,
): Promise<Response> {
  const server = await deps.mcpServerWorkflow.createLogic(deps);
  return runHandlerEffect(server.execute(payload), deps.request);
}

export const mcpServerOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  skipAuthResolution: true,
  skipBodyParsing: true,
  cors: {
    allowedOrigins: ["*"],
    allowCredentials: true,
  },
};
