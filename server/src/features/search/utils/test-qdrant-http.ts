import type { QdrantSearchStorage } from "../storage/qdrant-search-storage";
import type { QdrantSearchStorageInterface } from "../storage/types";

export type QdrantHttpRequest = {
  method: string;
  path: string;
  body?: unknown;
};

/**
 * A Qdrant HTTP endpoint in memory. It records each request and answers with
 * the REST envelope of Qdrant, or with the `Response` that a test returns.
 */
export const testQdrantHttp =
  (
    connect: (
      config: ConstructorParameters<typeof QdrantSearchStorage>[0],
    ) => QdrantSearchStorageInterface,
  ) =>
  (
    respond: (request: QdrantHttpRequest) => unknown = () => ({
      status: "completed",
    }),
    config: { timeoutMs?: number } = {},
  ) => {
    const requests: QdrantHttpRequest[] = [];
    const signals: AbortSignal[] = [];
    const headers: Headers[] = [];
    const storage = connect({
      endpoint: "https://qdrant.test/",
      apiKey: "test-key",
      collection: "memex_test",
      ...config,
      fetch: async (url, init) => {
        const request: QdrantHttpRequest = {
          method: init?.method ?? "GET",
          path: String(url).replace("https://qdrant.test", ""),
          ...(typeof init?.body === "string"
            ? { body: JSON.parse(init.body) as unknown }
            : {}),
        };
        requests.push(request);
        headers.push(new Headers(init?.headers));
        const signal = init?.signal;
        if (signal) signals.push(signal);
        // A real fetch rejects when its signal aborts.
        const aborted = new Promise<never>((_, reject) => {
          const abort = () =>
            reject(new DOMException("The operation was aborted", "AbortError"));
          if (signal?.aborted) abort();
          signal?.addEventListener("abort", abort, { once: true });
        });
        const answer = await Promise.race([respond(request), aborted]);
        return answer instanceof Response
          ? answer
          : Response.json({ status: "ok", result: answer });
      },
    });
    return { storage, requests, signals, headers };
  };
