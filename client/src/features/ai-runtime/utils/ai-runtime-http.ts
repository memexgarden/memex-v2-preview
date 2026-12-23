import { Cause, Effect, Exit } from "effect";

// Keeps the Promise service boundary while propagating caller abort into lazy Effect operations.
export async function runAiRuntimeEffect<A, E>(
  effect: Effect.Effect<A, E>,
  signal?: AbortSignal,
): Promise<A> {
  signal?.throwIfAborted();
  const exit = await Effect.runPromiseExit(
    effect,
    signal ? { signal } : undefined,
  );
  signal?.throwIfAborted();
  if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
  return exit.value;
}

export function assertOkEffect(
  response: Response,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    if (response.ok) return;

    const body = yield* Effect.tryPromise({
      try: () => response.text(),
      catch: () => "",
    }).pipe(
      // Keep the transport error useful when the response body is unreadable.
      Effect.catch(() => Effect.succeed("")),
    );

    // The runtime answers errors as { error, code }; keep its message and code.
    let parsed: { error?: unknown; code?: unknown } | null = null;
    try {
      parsed = JSON.parse(body) as { error?: unknown; code?: unknown };
    } catch {
      // Not JSON: the raw body goes into the message below.
    }
    const error: Error & { errorCode?: string } = new Error(
      typeof parsed?.error === "string" && parsed.error.trim()
        ? parsed.error
        : `Provider runtime returned ${response.status}${
            body.trim() ? `: ${body.trim()}` : ""
          }`,
    );
    if (typeof parsed?.code === "string") {
      // An unusable provider connection needs the user to reconnect it.
      error.errorCode =
        parsed.code === "connection_unavailable"
          ? "authentication_required"
          : parsed.code;
    }
    return yield* Effect.fail(error);
  });
}

export function assertOk(response: Response): Promise<void> {
  return runAiRuntimeEffect(assertOkEffect(response));
}

export function sleepWithSignalEffect(
  ms: number,
  signal: AbortSignal,
): Effect.Effect<void, unknown> {
  return Effect.callback<void, unknown>((resume) => {
    if (signal.aborted) {
      resume(Effect.fail(signal.reason));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resume(Effect.fail(signal.reason));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resume(Effect.void);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
    return Effect.sync(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    });
  });
}

export async function* readNdjsonStream<T>(
  response: Response,
  signal?: AbortSignal,
): AsyncGenerator<T, void, void> {
  if (!response.body) {
    signal?.throwIfAborted();
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let shouldCancel = false;
  let abortedBySignal = false;
  const onAbort = () => {
    abortedBySignal = true;
    void reader.cancel(signal?.reason).catch(() => undefined);
  };

  if (signal) {
    if (signal.aborted) {
      await reader.cancel(signal.reason).catch(() => undefined);
      reader.releaseLock();
      signal.throwIfAborted();
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    while (true) {
      signal?.throwIfAborted();
      shouldCancel = false;
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      shouldCancel = true;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        signal?.throwIfAborted();
        const trimmed = line.trim();
        if (trimmed) yield JSON.parse(trimmed) as T;
      }
    }

    signal?.throwIfAborted();
    const trailing = buffer.trim();
    if (trailing) yield JSON.parse(trailing) as T;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      if (shouldCancel && !abortedBySignal) await reader.cancel();
    } finally {
      reader.releaseLock();
    }
  }
}
