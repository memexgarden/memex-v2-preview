import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { getRpcAbortError } from "@/features/web-extension-rpc/utils/web-extension-rpc";

export type PendingCall = {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  queue: unknown[];
  /** Size of each queued stream value, as JSON characters. */
  queueSizes: number[];
  blockingResolvers: {
    resolve: (value: IteratorResult<unknown>) => void;
    reject: (reason?: unknown) => void;
  }[];
  isDone: boolean;
  failure?: { error: unknown };
  timeout?: ReturnType<typeof setTimeout>;
  cleanupAbort?: () => void;
  /** True once the caller iterates the call: only then may it stream. */
  expectsStream: boolean;
  moduleName: string;
  methodName: string;
  /** The document the call was sent to, with a document binding. */
  documentKey: string | null;
};

export function watchMobileRpcAbort(
  sources: AbortSignal[],
  cancel: (error: Error) => void,
) {
  if (!sources.length) return;
  // Ending a successful call must also detach both long-lived sources.
  const lifetime = sources.length > 1 ? new AbortController() : undefined;
  const signal = lifetime
    ? combineSignals(...sources, lifetime.signal)
    : sources[0];
  const onAbort = () => cancel(getRpcAbortError(signal));
  signal.addEventListener("abort", onAbort, { once: true });
  return () => {
    signal.removeEventListener("abort", onAbort);
    lifetime?.abort();
  };
}

export function waitForMobileRpcResponse() {
  // Register before posting because a bridge can answer synchronously.
  let resume!: (result: Effect.Effect<unknown, unknown>) => void;
  const initialPromise = runBoundaryEffect(
    Effect.callback<unknown, unknown>((complete) => {
      resume = complete;
    }),
  );
  return {
    initialPromise,
    resolve: (value: unknown) => resume(Effect.succeed(value)),
    reject: (error: unknown) => resume(Effect.fail(error)),
  };
}
