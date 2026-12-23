import http from "node:http";
import { backendLogger } from "../../core/live/backend-logger";

const MAX_REQUEST_BODY_BYTES = 1_000_000;
const SEARCH_PG_DIRECT_POOL_GLOBAL_KEY = Symbol.for("memex.searchPgDirectPool");

type ClosablePgPool = {
  end?: () => Promise<void>;
};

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

export async function closeDirectSearchPgPool() {
  const globalWithPool = globalThis as typeof globalThis & {
    [SEARCH_PG_DIRECT_POOL_GLOBAL_KEY]?: ClosablePgPool;
  };
  const pool = globalWithPool[SEARCH_PG_DIRECT_POOL_GLOBAL_KEY];
  if (!pool || typeof pool.end !== "function") {
    return;
  }
  Reflect.deleteProperty(globalWithPool, SEARCH_PG_DIRECT_POOL_GLOBAL_KEY);
  try {
    await pool.end();
  } catch (error) {
    backendLogger.error(
      "[background-workers] direct search pg pool close failed",
      {
        error,
      },
    );
  }
}
