import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export async function mcpServer(
  payload: unknown,
  deps: FunctionHandlerDeps,
): Promise<Response> {
  const server = await deps.mcpServerWorkflow.createLogic(deps);
  return server.execute(payload);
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
