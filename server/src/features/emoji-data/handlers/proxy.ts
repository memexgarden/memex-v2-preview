import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export async function emojiDataProxy(
  _payload: unknown,
  deps: FunctionHandlerDeps,
): Promise<Response> {
  const emojiData = await deps.emojiDataWorkflow.createLogic(deps);
  return emojiData.proxy(deps.request);
}

export const emojiDataProxyOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  skipBodyParsing: true,
  cors: { allowedOrigins: ["*"], allowCredentials: false },
};
