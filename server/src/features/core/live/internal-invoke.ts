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

/** True when a function only reads, so nobody needs it after its caller left. */
export function isFunctionRead(name: string): boolean {
  return nestedReads.has(name);
}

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
    (options?.demoAccess === "read" || isFunctionRead(name));
  return read ? owner : undefined;
}

export async function invokeHostedFunction({
  name,
  owner,
  invoke,
}: {
  name: string;
  owner?: AbortSignal;
  invoke: () => Effect.Effect<unknown, unknown>;
}): Promise<unknown> {
  const signal = nestedReadSignal({ owner, name });
  return runBoundaryEffect(Effect.suspend(invoke), { signal });
}
