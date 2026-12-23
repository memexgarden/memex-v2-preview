import { Effect } from "effect";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export async function publicImage(
  _payload: unknown,
  deps: FunctionHandlerDeps,
): Promise<Response> {
  return runHandlerEffect(
    Effect.gen(function* () {
      const image = yield* Effect.promise(() =>
        deps.publicImageWorkflow.createLogic(deps),
      );
      return yield* image.execute();
    }),
    deps.request,
  );
}

export const publicImageOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  skipBodyParsing: true,
  cors: { allowedOrigins: ["*"], allowCredentials: false },
};
