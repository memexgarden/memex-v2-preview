import type { IncomingMessage, ServerResponse } from "node:http";
import type { Effect } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";

export class RequestBodyError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": [
      "Authorization",
      "Content-Type",
      "x-memex-key",
      "x-memex-client-type",
      "x-memex-client-version",
      "x-memex-protocol-min",
      "x-memex-protocol-max",
      "x-memex-instance-id",
    ].join(", "),
  };
}

export function writeJson(
  response: ServerResponse,
  statusCode: number,
  value: unknown,
  headers: Record<string, string> = {},
): void {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...corsHeaders(),
    ...headers,
  });
  response.end(`${JSON.stringify(value)}\n`);
}

export function readHeader(
  request: IncomingMessage,
  name: string,
): string | undefined {
  const value = request.headers[name.toLowerCase()];
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

export async function readJsonBody(
  request: IncomingMessage,
  maxBytes = 64 * 1024,
): Promise<unknown> {
  const contentLength = Number(request.headers["content-length"] ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new RequestBodyError("Request body is too large", 413);
  }

  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.byteLength;
    if (bytes > maxBytes) {
      throw new RequestBodyError("Request body is too large", 413);
    }
    chunks.push(buffer);
  }

  if (chunks.length === 0) {
    throw new RequestBodyError("A JSON request body is required", 400);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestBodyError("Request body must be valid JSON", 400);
  }
}

/**
 * Runs the work of one request. It stops, and rejects with
 * `RequestCancelledError`, when the client leaves before the answer is sent.
 */
export async function runUntilDisconnect<A>(
  response: ServerResponse,
  work: Effect.Effect<A, unknown>,
): Promise<A> {
  const disconnected = new AbortController();
  const onResponseClose = () => {
    if (!response.writableFinished) disconnected.abort();
  };
  response.once("close", onResponseClose);
  // The client can leave while the server loads the code of the route.
  if (response.destroyed) onResponseClose();
  try {
    return await runBoundaryEffect(work, { signal: disconnected.signal });
  } finally {
    response.off("close", onResponseClose);
  }
}

export function bearerToken(request: IncomingMessage): string | null {
  const authorization = readHeader(request, "authorization")?.trim();
  if (!authorization?.toLowerCase().startsWith("bearer ")) return null;
  const token = authorization.slice(7).trim();
  return token || null;
}
