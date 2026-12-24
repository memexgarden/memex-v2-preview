import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../handlers/types";
import { runBoundaryEffect } from "./boundary-effect";

export type ContentProcessingOwnershipDeps = {
  services: Pick<FunctionHandlerDeps["services"], "workOwnership">;
};

export function getContentProcessingOwnershipKey(requestId: string): string {
  return `content-processing:${requestId}`;
}

/**
 * Marks the request as live while the work runs, so recovery in another
 * process leaves it alone.
 */
export function holdContentProcessingEffect<A, E>(params: {
  deps: ContentProcessingOwnershipDeps;
  requestId: string | null | undefined;
  work: Effect.Effect<A, E>;
}): Effect.Effect<A, E> {
  const { deps, requestId, work } = params;
  return requestId
    ? deps.services.workOwnership.hold(
        getContentProcessingOwnershipKey(requestId),
        work,
      )
    : work;
}

/**
 * Holds the request for work that has a Promise contract. The hold starts
 * before this returns: work handed to the background must take its own hold
 * before the caller releases one.
 */
export function holdContentProcessing<T>(params: {
  deps: ContentProcessingOwnershipDeps;
  requestId: string | null | undefined;
  work: () => Promise<T>;
}): Promise<T> {
  const { deps, requestId, work } = params;
  if (!requestId) {
    return work();
  }
  return runBoundaryEffect(
    holdContentProcessingEffect({
      deps,
      requestId,
      work: Effect.tryPromise({ try: work, catch: (error) => error }),
    }),
  );
}

/** Holds the request until work that already runs has ended. */
export function holdContentProcessingUntil<T>(params: {
  deps: ContentProcessingOwnershipDeps;
  requestId: string | null | undefined;
  promise: Promise<T>;
}): Promise<T> {
  const { promise, ...hold } = params;
  // The work can fail while the hold still connects. The returned promise
  // reports that failure, so it must not count as unhandled before then.
  void promise.catch(() => undefined);
  return holdContentProcessing({ ...hold, work: () => promise });
}
