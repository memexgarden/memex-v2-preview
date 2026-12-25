import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { readEffect } from "../../core/utils/read-effect";

/**
 * Work that belongs to none of the requests that wait for it. Each of them
 * enters and leaves once, and the work stops when the last one leaves.
 */
export type SharedWork<A> = {
  promise: Promise<A>;
  enter: () => void;
  leave: () => void;
};

export function startSharedWork<A>(params: {
  execute: (signal: AbortSignal) => Effect.Effect<A, unknown>;
  /** Runs when the work settles, and at once when the last request leaves. */
  onEnd: () => void;
}): SharedWork<A> {
  const controller = new AbortController();
  const { signal } = controller;
  let waiters = 0;
  let settled = false;
  const promise = Promise.resolve().then(() =>
    runBoundaryEffect(
      Effect.suspend(() => params.execute(signal)),
      { signal },
    ),
  );
  const finish = () => {
    settled = true;
    params.onEnd();
  };
  void promise.then(finish, finish);
  return {
    promise,
    enter: () => {
      waiters++;
    },
    leave: () => {
      if (--waiters > 0 || settled) return;
      params.onEnd();
      controller.abort();
    },
  };
}

/** Waits for the work that `find` returns, as one of its requests. */
export const waitForSharedWork = <A>(
  find: () => SharedWork<A>,
): Effect.Effect<A, unknown> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const work = find();
      work.enter();
      return work;
    }),
    (work) => readEffect(() => work.promise),
    (work) => Effect.sync(work.leave),
  );

/** The same request, but stopped by `signal` and not by its own client. */
export const withRequestSignal = (
  deps: FunctionHandlerDeps,
  signal: AbortSignal,
): FunctionHandlerDeps => ({
  ...deps,
  request: new Request(deps.request.url, {
    method: deps.request.method,
    headers: deps.request.headers,
    signal,
  }),
});
