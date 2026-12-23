import { Cause, Effect, Exit, Result } from "effect";
import {
  cloudFunctionReads,
  type CloudFunctionName,
} from "@app/common/features/cloud-functions/services/types";

const cancellableReads = new Set<CloudFunctionName>(cloudFunctionReads);

// The Promise API also serves older clients. Enforce Rule W at runtime.
export async function runCloudFunctionTask<A, E>({
  name,
  signal: caller,
  task,
}: {
  name: CloudFunctionName;
  signal?: AbortSignal;
  task: (signal?: AbortSignal) => Effect.Effect<A, E>;
}): Promise<A> {
  const signal = cancellableReads.has(name) ? caller : undefined;
  signal?.throwIfAborted();
  const exit = await Effect.runPromiseExit(task(signal), { signal });
  signal?.throwIfAborted();
  if (Exit.isSuccess(exit)) return exit.value;
  const expected = Cause.findError(exit.cause);
  if (Result.isSuccess(expected)) throw expected.success;
  throw Cause.squash(exit.cause);
}
