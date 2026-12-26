import { Effect, Fiber } from "effect";
import { untilAborted } from "../../core/utils/attempt";

export function sleepWithSignal(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error
        ? signal.reason
        : new Error("Operation aborted"),
    );
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : new Error("Operation aborted"),
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** The caller can leave. The shared work continues for the other callers. */
export function joinWithSignal<A>(
  fiber: Fiber.Fiber<A, unknown>,
  signal?: AbortSignal,
): Effect.Effect<A, unknown> {
  const joined = Fiber.join(fiber);
  return signal ? untilAborted(signal, joined) : joined;
}
