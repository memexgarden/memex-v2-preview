import { Cause, Effect, Exit, Fiber, Result, Scope } from "effect";

export function createRuntimeScope(params?: {
  parent?: Scope.Scope;
  strategy?: "sequential" | "parallel";
}): Scope.Closeable {
  return params?.parent
    ? Scope.forkUnsafe(params.parent, params.strategy)
    : Scope.makeUnsafe(params?.strategy);
}

export function isRuntimeScopeClosed(scope: Scope.Scope): boolean {
  return scope.state._tag === "Closed";
}

export function addSyncRuntimeFinalizer(
  scope: Scope.Scope,
  release: () => void,
): void {
  Effect.runSync(Scope.addFinalizer(scope, Effect.sync(release)));
}

export function closeRuntimeScopeSync(
  scope: Scope.Closeable,
  exit: Exit.Exit<unknown, unknown> = Exit.void,
): void {
  Effect.runSync(Scope.close(scope, exit));
}

function unwrapRuntimeExit<A, E>(exit: Exit.Exit<A, E>): A {
  if (Exit.isSuccess(exit)) return exit.value;
  const { cause } = exit;
  const expected = Cause.findError(cause);
  if (Result.isSuccess(expected)) throw expected.success;
  const defect = Cause.findDefect(cause);
  if (Result.isSuccess(defect)) throw defect.success;
  throw Cause.squash(cause);
}

/** Preserves expected errors and defects instead of wrapping them in FiberFailure. */
export async function runRuntimeEffect<A, E>(
  work: Effect.Effect<A, E>,
  options?: { signal?: AbortSignal },
): Promise<A> {
  const exit = await Effect.runPromiseExit(work, options);
  return unwrapRuntimeExit(exit);
}

export function forkInRuntimeScope(
  scope: Scope.Scope,
  work: Effect.Effect<void, never>,
): { fiber: Fiber.Fiber<void, never>; done: Promise<void> } {
  const fiber = Effect.runSync(Effect.forkIn(work, scope));
  const done = Effect.runPromise(Fiber.await(fiber)).then(() => undefined);
  return { fiber, done };
}

/** Sleeps without keeping the Node event loop alive and clears its timer on interruption. */
export function sleepUnrefEffect(delayMs: number): Effect.Effect<void> {
  return Effect.callback<void>((resume) => {
    const timer = setTimeout(() => resume(Effect.void), Math.max(0, delayMs));
    timer.unref();
    return Effect.sync(() => clearTimeout(timer));
  });
}
