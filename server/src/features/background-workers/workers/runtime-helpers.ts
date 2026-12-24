import http from "node:http";

const MAX_REQUEST_BODY_BYTES = 1_000_000;

export interface BackgroundWorkerRequest {
  request: http.IncomingMessage;
  response: http.ServerResponse;
  requestId: string | string[];
}

export function sendJson(
  response: http.ServerResponse,
  status: number,
  body: unknown,
  headers: http.OutgoingHttpHeaders = {},
) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

/** The caller may send the request again: the next process takes it. */
export function sendStopping({
  response,
  requestId,
}: Pick<BackgroundWorkerRequest, "response" | "requestId">) {
  sendJson(
    response,
    503,
    { error: "Background workers are stopping" },
    { "x-request-id": requestId },
  );
}

export function isAuthorizedBearer(
  request: http.IncomingMessage,
  expectedToken: string,
) {
  if (!expectedToken) {
    return false;
  }

  const header = request.headers.authorization;
  const authorizationHeader = Array.isArray(header)
    ? (header[0] ?? "")
    : (header ?? "");
  const bearerToken = authorizationHeader.startsWith("Bearer ")
    ? authorizationHeader.slice(7).trim()
    : "";
  return bearerToken === expectedToken;
}

export async function readJsonBody(
  request: http.IncomingMessage,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > MAX_REQUEST_BODY_BYTES) {
      throw new Error("Request body too large");
    }
    chunks.push(buffer);
  }

  if (chunks.length === 0) {
    return {};
  }

  const rawBody = Buffer.concat(chunks).toString("utf8").trim();
  if (!rawBody) {
    return {};
  }

  try {
    return JSON.parse(rawBody);
  } catch {
    throw new Error("Invalid JSON body");
  }
}

export function resolveBackgroundWorkerAuthToken() {
  return process.env.BACKGROUND_WORKER_SERVICE_TOKEN?.trim() ?? "";
}
