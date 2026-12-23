import { Effect } from "effect";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { getEnv } from "../../core/utils/env";
import { QdrantHttpError } from "../../core/utils/qdrant-http-error";
import { record } from "../utils/qdrant-search-helpers";

export interface QdrantConnection {
  endpoint: string;
  apiKey: string;
  timeoutMs: number;
  fetchFn: typeof fetch;
}

export function allowsPrivateHttp(hostname: string): boolean {
  // URL.hostname already canonicalizes IPv4 and bracketed IPv6 literals.
  const host = hostname.replace(/\.$/, "");
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host.endsWith(".internal") ||
    host.endsWith(".local") ||
    host.endsWith(".svc") ||
    /^\[f[cd][0-9a-f]{2}:/.test(host) ||
    /^(?:10\.\d+|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+$/.test(host)
  ) {
    return true;
  }

  // A bare service name depends on the deployment's DNS search domain.
  return (
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname) &&
    host === getEnv("QDRANT_PRIVATE_HTTP_HOST").trim().toLowerCase()
  );
}

type QdrantRequest = [
  connection: QdrantConnection,
  method: string,
  path: string,
  body?: unknown,
  textResponse?: boolean,
  options?: { timeoutMs?: number },
];

export function requestQdrantEffect(
  ...[
    connection,
    method,
    path,
    body,
    textResponse = false,
    options,
  ]: QdrantRequest
): Effect.Effect<unknown, unknown> {
  const timeoutMs = options?.timeoutMs ?? connection.timeoutMs;
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await connection.fetchFn(
        `${connection.endpoint}${path}`,
        {
          method,
          headers: {
            "api-key": connection.apiKey,
            "Content-Type": "application/json",
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal,
          redirect: "error",
        },
      );
      if (!response.ok) throw new QdrantHttpError(method, response.status);
      if (textResponse) return response.text();
      const envelope = record(await response.json(), "response envelope");
      if (envelope.status !== "ok" || !("result" in envelope))
        throw new Error("Qdrant returned an unsuccessful response");
      return envelope.result;
    },
    catch: (error) => error,
  }).pipe(
    Effect.timeoutOrElse({
      duration: timeoutMs,
      orElse: () =>
        Effect.fail(new Error(`Qdrant request timed out after ${timeoutMs}ms`)),
    }),
  );
}

export async function requestQdrant(
  connection: QdrantConnection,
  method: string,
  path: string,
  body?: unknown,
  textResponse = false,
  options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<unknown> {
  try {
    return await runBoundaryEffect(
      requestQdrantEffect(
        connection,
        method,
        path,
        body,
        textResponse,
        options,
      ),
      { signal: options?.signal },
    );
  } catch (error) {
    // Promise callers expect the abort error of fetch.
    if (error instanceof RequestCancelledError)
      throw new DOMException("The operation was aborted", "AbortError");
    throw error;
  }
}
