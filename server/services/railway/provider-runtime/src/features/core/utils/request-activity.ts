import type { IncomingMessage, ServerResponse } from "node:http";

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
 * Answers a request, and counts it as activity until its handler settled and
 * its response ended. A health request does not keep the service awake.
 */
export function answerWithActivity(params: {
  request: IncomingMessage;
  response: ServerResponse;
  beginActive: () => () => void;
  handle: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
}): Promise<void> {
  const { request, response } = params;
  let endActivity = isHealthRequest(request) ? null : params.beginActive();
  let handlerSettled = false;
  let responseEnded = false;
  const releaseIfDone = () => {
    if (handlerSettled && responseEnded) {
      endActivity?.();
      endActivity = null;
    }
  };
  if (endActivity) {
    const onResponseDone = () => {
      responseEnded = true;
      releaseIfDone();
    };
    response.once("finish", onResponseDone);
    response.once("close", onResponseDone);
  }

  return params
    .handle(request, response)
    .catch(() => {
      response.destroy();
    })
    .finally(() => {
      handlerSettled = true;
      if (response.writableEnded || response.destroyed) {
        responseEnded = true;
      }
      releaseIfDone();
    });
}
