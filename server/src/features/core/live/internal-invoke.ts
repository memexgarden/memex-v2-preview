import { Effect } from "effect";
import { cloudFunctionReads } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerOptions } from "../handlers/types";
import { backgroundWorkerFunctionNames } from "../utils/background-worker-service-auth";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../utils/boundary-effect";

// Keep hosted bundles independent of the direct runtime's handler imports.
const nestedReads = new Set<string>([
  ...cloudFunctionReads,
  "fetch-youtube-transcript",
  "stream-search",
]);

export function nestedReadSignal({
  owner,
  name,
  options,
}: {
  owner?: AbortSignal;
  name: string;
  options?: FunctionHandlerOptions;
}): AbortSignal | undefined {
  // Check before detaching a newly submitted write or worker from its caller.
  if (owner?.aborted) throw new RequestCancelledError();
  if (backgroundWorkerFunctionNames.has(name)) return undefined;
  const read =
    options?.cancelOnDisconnect ??
    (options?.demoAccess === "read" || nestedReads.has(name));
  return read ? owner : undefined;
}

export async function invokeHostedFunction({
  name,
  owner,
  invoke,
}: {
  name: string;
  owner?: AbortSignal;
  invoke: (signal?: AbortSignal) => Promise<unknown>;
}): Promise<unknown> {
  const signal = nestedReadSignal({ owner, name });
  return runBoundaryEffect(
    Effect.tryPromise({
      try: () => invoke(signal),
      catch: (error) => error,
    }),
    { signal },
  );
}
