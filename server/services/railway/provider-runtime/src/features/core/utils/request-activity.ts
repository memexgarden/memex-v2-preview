import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, type Scope } from "effect";
import {
  addSyncRuntimeFinalizer,
  closeRuntimeScopeSync,
  createRuntimeScope,
  runRuntimeEffect,
} from "./runtime-scope";

function isHealthRequest(request: IncomingMessage): boolean {
  if (request.method !== "GET") return false;
  try {
    const url = new URL(
      request.url ?? "/",
      `http://${request.headers.host ?? "127.0.0.1"}`,
    );
    return url.pathname === "/health";
  } catch {
    return false;
  }
}

/**
 * Answers a request inside a per-request Effect scope, counting it as activity
 * until both its handler settles and its response ends. Health requests do not
 * keep the service awake.
 */
export function answerWithActivity(params: {
  request: IncomingMessage;
  response: ServerResponse;
  beginActive: () => () => void;
  handle: (
    request: IncomingMessage,
    response: ServerResponse,
  ) => Effect.Effect<void, unknown> | Promise<void>;
  processScope?: Scope.Scope;
}): Promise<void> {
  const { request, response } = params;
  const requestScope = createRuntimeScope({ parent: params.processScope });
  let handlerSettled = false;
  let responseEnded = false;
  const releaseIfDone = () => {
    if (handlerSettled && responseEnded) {
      closeRuntimeScopeSync(requestScope);
    }
  };
  if (!isHealthRequest(request)) {
    const endActivity = params.beginActive();
    const onResponseDone = () => {
      responseEnded = true;
      releaseIfDone();
    };
    addSyncRuntimeFinalizer(requestScope, () => {
      response.off("finish", onResponseDone);
      response.off("close", onResponseDone);
      endActivity();
    });
    response.once("finish", onResponseDone);
    response.once("close", onResponseDone);
  }

  return runRuntimeEffect(
    Effect.suspend(() => {
      const outcome = params.handle(request, response);
      return Effect.isEffect(outcome)
        ? outcome
        : Effect.tryPromise({
            try: () => outcome,
            catch: (error) => error,
          });
    }).pipe(
      Effect.catchCause(() =>
        Effect.sync(() => {
          response.destroy();
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          handlerSettled = true;
          if (response.writableEnded || response.destroyed) {
            responseEnded = true;
          }
          releaseIfDone();
        }),
      ),
    ),
  );
}
