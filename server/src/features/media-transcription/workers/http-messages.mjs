import { Effect } from "effect";
import { safeJsonParse } from "./request-values.mjs";
import { logStage } from "./stage-log.mjs";
import { attempt, attemptSync } from "./worker-effects.mjs";
import { serializeErrorDetails } from "./worker-errors.mjs";

export function sendJson(response, status, body, headers = {}) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type, x-request-id",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

export function attachContainerRequestLifecycleLogging({
  request,
  requestId,
  route,
  method,
  response,
}) {
  let responseFinished = false;

  const logAborted = () => {
    logStage(
      requestId,
      "Container request aborted before response completion",
      {
        route,
        method,
        requestAborted: request.aborted === true,
        responseFinished,
        responseWritableEnded: response.writableEnded === true,
      },
    );
  };

  const logRequestError = (error) => {
    logStage(requestId, "Container request stream error", {
      route,
      method,
      requestAborted: request.aborted === true,
      responseFinished,
      responseWritableEnded: response.writableEnded === true,
      errorDetails: serializeErrorDetails(error),
    });
  };

  const logResponseClosed = () => {
    if (responseFinished || response.writableEnded === true) {
      return;
    }

    logStage(requestId, "Container response stream closed before finish", {
      route,
      method,
      requestAborted: request.aborted === true,
      responseFinished,
      responseWritableEnded: response.writableEnded === true,
    });
  };

  const markResponseFinished = () => {
    responseFinished = true;
  };

  request.once("aborted", logAborted);
  request.once("error", logRequestError);
  response.once("finish", markResponseFinished);
  response.once("close", logResponseClosed);

  return () => {
    request.removeListener("aborted", logAborted);
    request.removeListener("error", logRequestError);
    response.removeListener("finish", markResponseFinished);
    response.removeListener("close", logResponseClosed);
  };
}

export function extractIncomingHeader(request, name) {
  const value = request.headers[name];
  if (Array.isArray(value)) {
    return typeof value[0] === "string" ? value[0] : "";
  }
  return typeof value === "string" ? value : "";
}

function resolveMediaTranscriptionAuthToken() {
  return (
    process.env.MEDIA_TRANSCRIPTION_SERVICE_TOKEN?.trim() ||
    process.env.MEDIA_TRANSCRIPTION_SHARED_TOKEN?.trim() ||
    ""
  );
}

export function rejectUnauthorizedSessionRequest(request, response) {
  const expectedToken = resolveMediaTranscriptionAuthToken();
  if (!expectedToken) {
    sendJson(response, 500, {
      error: "Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN configuration",
    });
    return true;
  }
  if (!isAuthorizedBearer(request, expectedToken)) {
    sendJson(response, 401, { error: "Unauthorized" });
    return true;
  }
  return false;
}

function isAuthorizedBearer(request, expectedToken) {
  const authorizationHeader = extractIncomingHeader(request, "authorization");
  const bearerToken = authorizationHeader.startsWith("Bearer ")
    ? authorizationHeader.slice(7).trim()
    : "";

  return expectedToken.length > 0 && bearerToken === expectedToken;
}

export function corsHeadersForRequest(request) {
  const origin = extractIncomingHeader(request, "origin");
  return {
    "access-control-allow-origin": origin || "*",
    "access-control-allow-headers": "authorization, content-type, x-request-id",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    vary: "origin",
  };
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];

    request.on("data", (chunk) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    request.on("error", reject);
  });
}

export function readJsonBody(request) {
  return attempt(() => readRequestBody(request)).pipe(
    Effect.flatMap((body) =>
      attemptSync(() => (body.trim().length === 0 ? {} : JSON.parse(body))),
    ),
  );
}

export function readRequestBuffer(request, { maxBytes }) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let rejected = false;

    request.on("data", (chunk) => {
      if (rejected) {
        return;
      }

      const buffer = Buffer.from(chunk);
      totalBytes += buffer.length;
      if (totalBytes > maxBytes) {
        rejected = true;
        reject(
          Object.assign(
            new Error(
              `Request body exceeds ${maxBytes} byte image conversion limit`,
            ),
            {
              statusCode: 413,
            },
          ),
        );
        return;
      }

      chunks.push(buffer);
    });
    request.on("end", () => {
      if (!rejected) {
        resolve(Buffer.concat(chunks));
      }
    });
    request.on("error", (error) => {
      if (!rejected) {
        reject(error);
      }
    });
  });
}

export function sendRequestError({
  error,
  headers = {},
  requestId,
  response,
  status,
}) {
  sendJson(
    response,
    status,
    { error, requestId },
    { "x-request-id": requestId, ...headers },
  );
}

export function sendMissingAudioStream({ headers, requestId, response }) {
  sendJson(
    response,
    422,
    {
      error: "Missing audio stream",
      code: "MISSING_AUDIO_STREAM",
      requestId,
    },
    headers,
  );
}

export const describeGroqRefusal = ({ error, requestId }) => ({
  error: `Groq refused the transcription with status ${error.status}`,
  requestId,
});

export function sendGroqRefusal({ error, requestId, response }) {
  sendUpstreamError({
    answer: describeGroqRefusal({ error, requestId }),
    error,
    requestId,
    response,
  });
}

export function sendUpstreamError({
  error,
  requestId,
  response,
  answer = safeJsonParse(error.body) ?? { error: error.body },
}) {
  sendJson(response, error.status, answer, {
    "x-request-id": requestId,
    ...(error.requestId ? { "x-upstream-request-id": error.requestId } : {}),
    ...(error.region ? { "x-upstream-region": error.region } : {}),
    ...(error.cfRay ? { "x-upstream-cf-ray": error.cfRay } : {}),
  });
}

// Answers a request without the service token and says that it did so.
export function rejectUnauthorizedRequest({ request, requestId, response }) {
  const expectedToken = resolveMediaTranscriptionAuthToken();
  if (!expectedToken) {
    sendRequestError({
      error: "Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN configuration",
      requestId,
      response,
      status: 500,
    });
    return true;
  }
  if (!isAuthorizedBearer(request, expectedToken)) {
    sendRequestError({
      error: "Unauthorized",
      requestId,
      response,
      status: 401,
    });
    return true;
  }
  return false;
}
