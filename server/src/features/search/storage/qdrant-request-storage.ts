import { getEnv } from "../../core/utils/env";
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
  const timeoutMs = options?.timeoutMs ?? connection.timeoutMs;
  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  if (options?.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener("abort", onParentAbort, {
        once: true,
      });
    }
  }
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const response = await connection.fetchFn(`${connection.endpoint}${path}`, {
      method,
      headers: {
        "api-key": connection.apiKey,
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: controller.signal,
      redirect: "error",
    });
    // Remote errors may echo query text or credentials. Keep errors safe for worker logs.
    if (!response.ok)
      throw new Error(
        `Qdrant ${method} request failed with HTTP ${response.status}`,
      );
    if (textResponse) return await response.text();
    const envelope = record(await response.json(), "response envelope");
    if (envelope.status !== "ok" || !("result" in envelope))
      throw new Error("Qdrant returned an unsuccessful response");
    return envelope.result;
  } catch (error) {
    if (timedOut)
      throw new Error(`Qdrant request timed out after ${timeoutMs}ms`);
    throw error;
  } finally {
    clearTimeout(timeout);
    options?.signal?.removeEventListener("abort", onParentAbort);
  }
}
