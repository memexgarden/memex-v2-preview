import { Cause, Effect, Exit, Result } from "effect";
import {
  cloudFunctionReads,
  type CloudFunctionName,
} from "@app/common/features/cloud-functions/services/types";

const cancellableReads = new Set<CloudFunctionName>(cloudFunctionReads);
const DEFAULT_WARM_UP_TIMEOUT_MS = 5_000;

function createWarmUpTimeoutError(
  name: CloudFunctionName,
  timeoutMs: number,
): Error {
  const error = new Error(
    `[CloudFunctionsService] ${String(name)} warm-up timed out after ${timeoutMs}ms`,
  );
  error.name = "AbortError";
  return error;
}

// The Promise API also serves older clients. Enforce Rule W at runtime.
export async function runCloudFunctionTask<Input, A, E>({
  name,
  input,
  signal: caller,
  task,
}: {
  name: CloudFunctionName;
  signal?: AbortSignal;
  input: Input;
  task: (
    input: Input | { action: "status" },
    signal?: AbortSignal,
  ) => Effect.Effect<A, E>;
}): Promise<A> {
  const status =
    caller &&
    (name === "manage-x-sync" || name === "self-serve-user-data-migration") &&
    typeof input === "object" &&
    input !== null &&
    "action" in input &&
    input.action === "status" &&
    Object.keys(input).length === 1 &&
    Object.hasOwn(input, "action");
  const signal = cancellableReads.has(name) || status ? caller : undefined;
  signal?.throwIfAborted();
  // Keep the checked action stable while the service waits for a token.
  const exit = await Effect.runPromiseExit(
    task(status ? { action: "status" } : input, signal),
    { signal },
  );
  signal?.throwIfAborted();
  if (Exit.isSuccess(exit)) return exit.value;
  const expected = Cause.findError(exit.cause);
  if (Result.isSuccess(expected)) throw expected.success;
  throw Cause.squash(exit.cause);
}

export async function runCloudFunctionWarmUp<E>({
  name,
  signal: caller,
  timeoutMs = DEFAULT_WARM_UP_TIMEOUT_MS,
  task,
}: {
  name: CloudFunctionName;
  signal?: AbortSignal;
  timeoutMs?: number;
  task: () => Effect.Effect<void, E>;
}): Promise<void> {
  if (caller?.aborted) return;
  const bounded = task().pipe(
    Effect.timeoutOrElse({
      duration: timeoutMs,
      orElse: () => Effect.fail(createWarmUpTimeoutError(name, timeoutMs)),
    }),
  );
  const exit = await Effect.runPromiseExit(bounded, { signal: caller });
  if (caller?.aborted) return;
  if (Exit.isSuccess(exit)) return;
  const expected = Cause.findError(exit.cause);
  if (Result.isSuccess(expected)) throw expected.success;
  throw Cause.squash(exit.cause);
}
