import type { Effect } from "effect";
import { runBoundaryEffect } from "../utils/boundary-effect";

/**
 * Stops work at a named point, as a worker does at its stop. The doubles and
 * the `fetch` of a test call `reach` at the points that can matter.
 */
export function createStopPoint() {
  let onReached: (point: string) => Promise<void> = async () => {};
  return {
    reach: (point: string) => onReached(point),

    /**
     * When the stop is over, the process is gone: what still runs then gets
     * an error at its next point, and reaches the database no more.
     */
    async runUntil(
      work: Effect.Effect<unknown, unknown>,
      isStopPoint: (point: string) => boolean,
    ): Promise<void> {
      const stop = new AbortController();
      let ended = false;
      onReached = async (point) => {
        if (!stop.signal.aborted && isStopPoint(point)) {
          stop.abort();
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (ended) throw new TypeError("The process has ended");
      };
      const [run] = await Promise.allSettled([
        runBoundaryEffect(work, { signal: stop.signal }),
      ]);
      ended = true;
      if (!stop.signal.aborted) {
        throw new Error("The work ended before its stop point", { cause: run });
      }
      // Lets work that outlived the stop fail before the next start.
      await new Promise((resolve) => setTimeout(resolve, 200));
      onReached = async () => {};
    },
  };
}

/** Names a request by its method, its URL and its text body. */
export function describeRequest(
  input: RequestInfo | URL,
  init?: RequestInit,
): string {
  const request = input instanceof Request ? input : undefined;
  const method = init?.method ?? request?.method ?? "GET";
  const body = typeof init?.body === "string" ? init.body : "";
  return `${method} ${request?.url ?? String(input)} ${body}`;
}
