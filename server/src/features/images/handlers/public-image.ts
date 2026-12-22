import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export async function publicImage(
  _payload: unknown,
  deps: FunctionHandlerDeps,
): Promise<Response> {
  const image = await deps.publicImageWorkflow.createLogic(deps);
  return image.execute();
}

export const publicImageOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  skipBodyParsing: true,
  cors: { allowedOrigins: ["*"], allowCredentials: false },
};
