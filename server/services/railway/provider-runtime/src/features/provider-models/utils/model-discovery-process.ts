import { Effect } from "effect";
import type {
  ProcessExecutor,
  ProcessLaunchSpec,
  RuntimeProcessHandle,
} from "../../provider-execution/types";

export function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

const ANSI_ESCAPE_SEQUENCE = new RegExp(
  `${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`,
  "g",
);

export function stripAnsi(value: string): string {
  return value.replace(ANSI_ESCAPE_SEQUENCE, "");
}

const DISCOVERY_TIMEOUT_MS = 20_000;

export function fetchModelCatalog(params: {
  url: string;
  headers: Record<string, string>;
  signal?: AbortSignal;
  rejection: (response: Response) => string;
}): Effect.Effect<unknown, unknown> {
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(params.url, {
        headers: params.headers,
        signal: params.signal
          ? AbortSignal.any([params.signal, signal])
          : signal,
      });
      signal.throwIfAborted();
      if (!response.ok) throw new Error(params.rejection(response));
      return response.json();
    },
    catch: (error) => error,
  }).pipe(
    Effect.timeoutOrElse({
      duration: DISCOVERY_TIMEOUT_MS,
      orElse: () =>
        Effect.fail(
          new DOMException(
            "The operation was aborted due to timeout",
            "TimeoutError",
          ),
        ),
    }),
  );
}

export function discoverWithProcess<T>(params: {
  processes: ProcessExecutor;
  spec: ProcessLaunchSpec;
  read: (handle: RuntimeProcessHandle, signal: AbortSignal) => Promise<T>;
}): Effect.Effect<T, unknown> {
  return Effect.acquireUseRelease(
    Effect.tryPromise({
      try: () => params.processes.start(params.spec),
      catch: (error) => error,
    }),
    (handle) =>
      Effect.tryPromise({
        try: (signal) => params.read(handle, signal),
        catch: (error) => error,
      }).pipe(
        Effect.timeoutOrElse({
          duration: DISCOVERY_TIMEOUT_MS,
          orElse: () =>
            Effect.fail(new Error("Provider model discovery timed out")),
        }),
      ),
    (handle) =>
      Effect.promise(() => {
        handle.cancel();
        // A failed exit must not replace the discovery result.
        return handle.wait().then(
          () => undefined,
          () => undefined,
        );
      }),
  );
}
