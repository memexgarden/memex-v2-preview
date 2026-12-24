import { Effect } from "effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export function emojiDataProxy(
  _payload: unknown,
  deps: FunctionHandlerDeps,
): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    const emojiData = yield* Effect.tryPromise({
      try: () => deps.emojiDataWorkflow.createLogic(deps),
      catch: (error) => error,
    });
    return yield* emojiData.proxy(deps.request);
  });
}

export const emojiDataProxyOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  skipBodyParsing: true,
  cors: { allowedOrigins: ["*"], allowCredentials: false },
};
