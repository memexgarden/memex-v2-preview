import { Effect } from "effect";
import { backendLogger } from "../../core/live/backend-logger";
import { attempt } from "../../core/utils/attempt";
import {
  isWorkerPayload,
  type BackgroundWorkerRunner,
  type CaptureBackgroundWorkerException,
} from "../types";
import { serializeBackgroundWorkerError } from "../utils/worker-process-error";
import {
  isAuthorizedBearer,
  readJsonBody,
  resolveBackgroundWorkerAuthToken,
  sendJson,
  sendStopping,
  type BackgroundWorkerRequest,
} from "./runtime-helpers";

export const handlePdfInitializeRequest = Effect.fnUntraced(function* (
  { request, response, requestId }: BackgroundWorkerRequest,
  deps: {
    enabledRunnerNames: string[];
    startedRunnersByName: ReadonlyMap<string, BackgroundWorkerRunner>;
    captureException: CaptureBackgroundWorkerException;
    isStopping: () => boolean;
  },
) {
  const expectedToken = resolveBackgroundWorkerAuthToken();
  if (!isAuthorizedBearer(request, expectedToken)) {
    backendLogger.warn(
      "[background-workers] unauthorized pdf initialize request",
      {
        requestId,
      },
    );
    sendJson(
      response,
      401,
      { error: "Unauthorized" },
      { "x-request-id": requestId },
    );
    return;
  }

  const initializeSource =
    deps.startedRunnersByName.get("pdf-ingestion")?.initializeSource;
  if (!initializeSource) {
    sendJson(
      response,
      404,
      {
        error: "PDF ingestion runner is not enabled",
        enabledRunnerNames: deps.enabledRunnerNames,
      },
      { "x-request-id": requestId },
    );
    return;
  }

  yield* Effect.gen(function* () {
    const payload = yield* attempt(() => readJsonBody(request));
    // The stop can come while the body still arrives.
    if (deps.isStopping()) {
      sendStopping({ response, requestId });
      return;
    }
    const result = yield* attempt(() => initializeSource(payload));
    sendJson(
      response,
      200,
      {
        ok: true,
        result,
      },
      { "x-request-id": requestId },
    );
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        if (
          isWorkerPayload(error) &&
          error.errorCode === "SAVE_CONTENT_INSUFFICIENT_CREDITS"
        ) {
          sendJson(
            response,
            402,
            {
              ok: false,
              error: error.message,
              errorCode: error.errorCode,
            },
            { "x-request-id": requestId },
          );
          return;
        }
        const { normalizedError, errorBody } =
          serializeBackgroundWorkerError(error);
        backendLogger.error("[background-workers] pdf initialize failed", {
          requestId,
          error: normalizedError,
        });
        void deps.captureException(normalizedError, {
          context: "background-workers.pdf-initialize",
          extras: {
            requestId: String(requestId),
          },
        });
        sendJson(
          response,
          500,
          {
            ok: false,
            error: errorBody.message,
            errorDetails: errorBody,
          },
          { "x-request-id": requestId },
        );
      }),
    ),
  );
});
