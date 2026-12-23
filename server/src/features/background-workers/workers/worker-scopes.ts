import { Cause, Effect, Exit, Result, Scope } from "effect";
import type {
  BackgroundWorkerLockServiceInterface,
  ExclusiveRunResult,
} from "../types";

export class WorkerJobInterruptedError extends Error {
  constructor(message = "Background worker job interrupted") {
    super(message);
    this.name = "WorkerJobInterruptedError";
  }
}

export function isWorkerJobInterruptedError(
  error: unknown,
): error is WorkerJobInterruptedError {
  return error instanceof WorkerJobInterruptedError;
}

function unrefTimer(timer: unknown): void {
  if (
    timer !== null &&
    typeof timer === "object" &&
    "unref" in timer &&
    typeof (timer as { unref?: unknown }).unref === "function"
  ) {
    (timer as { unref: () => void }).unref();
  }
}

function toSafeFinalizerEffect(
  cleanup: () => void | Promise<void>,
  onError?: (error: unknown) => void,
): Effect.Effect<void> {
  return Effect.tryPromise({
    try: () => Promise.resolve().then(cleanup),
    catch: (error) => error,
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        onError?.(error);
      }),
    ),
  );
}

export function unwrapWorkerJobExit<A, E>(exit: Exit.Exit<A, E>): A {
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  const { cause } = exit;
  if (Cause.hasInterruptsOnly(cause)) {
    throw new WorkerJobInterruptedError();
  }
  const expected = Cause.findError(cause);
  if (Result.isSuccess(expected)) {
    throw expected.success;
  }
  const defect = Cause.findDefect(cause);
  if (Result.isSuccess(defect)) {
    throw defect.success;
  }
  throw Cause.squash(cause);
}

export interface WorkerScope {
  readonly scope: Scope.Closeable;
  readonly signal: AbortSignal;
  readonly isStopping: boolean;
  registerSyncFinalizer(
    cleanup: () => void,
    onError?: (error: unknown) => void,
  ): void;
  registerFinalizer(
    cleanup: () => void | Promise<void>,
    onError?: (error: unknown) => void,
  ): Promise<void>;
  registerInterval(options: {
    delayMs: number;
    callback: () => void;
    unref?: boolean;
    setIntervalFn?: typeof setInterval;
    clearIntervalFn?: typeof clearInterval;
  }): () => void;
  registerTimeout(options: {
    delayMs: number;
    callback: () => void;
    unref?: boolean;
    setTimeoutFn?: typeof setTimeout;
    clearTimeoutFn?: typeof clearTimeout;
  }): () => void;
  sleepInterruptible(delayMs: number): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * Owns the lifetime of a worker process or runner. Closing it marks the scope
 * as stopping immediately, aborts interruptible waits, and runs registered
 * finalizers in reverse (LIFO) order.
 */
export function createWorkerScope(): WorkerScope {
  const scope = Scope.makeUnsafe("sequential");
  const controller = new AbortController();
  let stopping = false;
  let closePromise: Promise<void> | null = null;

  const isClosed = () => stopping || scope.state._tag === "Closed";

  const registerSyncFinalizer = (
    cleanup: () => void,
    onError?: (error: unknown) => void,
  ) => {
    const safeEffect = Effect.sync(() => {
      try {
        cleanup();
      } catch (error) {
        onError?.(error);
      }
    });
    Effect.runSync(Scope.addFinalizer(scope, safeEffect));
  };

  const registerFinalizer = (
    cleanup: () => void | Promise<void>,
    onError?: (error: unknown) => void,
  ): Promise<void> => {
    const safeEffect = toSafeFinalizerEffect(cleanup, onError);
    if (scope.state._tag === "Closed") {
      return Effect.runPromise(Scope.addFinalizer(scope, safeEffect));
    }
    Effect.runSync(Scope.addFinalizer(scope, safeEffect));
    return Promise.resolve();
  };

  return {
    scope,
    signal: controller.signal,
    get isStopping() {
      return isClosed();
    },
    registerSyncFinalizer,
    registerFinalizer,
    registerInterval({
      delayMs,
      callback,
      unref = true,
      setIntervalFn = setInterval,
      clearIntervalFn = clearInterval,
    }) {
      if (isClosed()) {
        return () => {};
      }
      let cleared = false;
      const timer = setIntervalFn(() => {
        if (!isClosed()) {
          callback();
        }
      }, delayMs);
      if (unref) {
        unrefTimer(timer);
      }
      const clear = () => {
        if (cleared) return;
        cleared = true;
        clearIntervalFn(timer);
      };
      registerSyncFinalizer(clear);
      return clear;
    },
    registerTimeout({
      delayMs,
      callback,
      unref = true,
      setTimeoutFn = setTimeout,
      clearTimeoutFn = clearTimeout,
    }) {
      if (isClosed()) {
        return () => {};
      }
      let cleared = false;
      const timer = setTimeoutFn(() => {
        cleared = true;
        if (!isClosed()) {
          callback();
        }
      }, delayMs);
      if (unref) {
        unrefTimer(timer);
      }
      const clear = () => {
        if (cleared) return;
        cleared = true;
        clearTimeoutFn(timer);
      };
      registerSyncFinalizer(clear);
      return clear;
    },
    async sleepInterruptible(delayMs: number): Promise<boolean> {
      if (isClosed()) {
        return false;
      }
      const wait = Effect.callback<void>((resume) => {
        const timer = setTimeout(
          () => resume(Effect.void),
          Math.max(0, delayMs),
        );
        unrefTimer(timer);
        return Effect.sync(() => clearTimeout(timer));
      });
      const exit = await Effect.runPromiseExit(wait, {
        signal: controller.signal,
      });
      if (Exit.isSuccess(exit)) {
        return !isClosed();
      }
      if (Cause.hasInterruptsOnly(exit.cause)) {
        return false;
      }
      throw Cause.squash(exit.cause);
    },
    close() {
      if (closePromise) {
        return closePromise;
      }
      stopping = true;
      if (!controller.signal.aborted) {
        controller.abort(new WorkerJobInterruptedError("Worker scope closed"));
      }
      closePromise = Effect.runPromise(Scope.close(scope, Exit.void));
      return closePromise;
    },
  };
}

export interface ClaimedJobContext {
  readonly scope: Scope.Scope;
  readonly signal: AbortSignal;
  addFinalizer(
    cleanup: (exit: Exit.Exit<unknown, unknown>) => void | Promise<void>,
  ): void;
}

interface ActiveClaimedJob {
  readonly controller: AbortController;
  readonly done: Promise<void>;
}

export interface ClaimedJobTracker {
  readonly size: number;
  run<A>(
    work: (
      context: ClaimedJobContext,
    ) => Effect.Effect<A, unknown, Scope.Scope>,
    options?: {
      signal?: AbortSignal;
      onRelinquish?: (exit: Exit.Exit<A, unknown>) => void | Promise<void>;
    },
  ): Promise<A>;
  runPromise<A>(
    work: (context: ClaimedJobContext) => Promise<A>,
    options?: {
      signal?: AbortSignal;
      onRelinquish?: (exit: Exit.Exit<A, unknown>) => void | Promise<void>;
    },
  ): Promise<A>;
  drain(): Promise<void>;
  interruptAll(): Promise<void>;
}

/**
 * Runs each claimed job execution in its own separate Effect Scope so per-job
 * resources release when that claim finishes, while remaining isolated from
 * the worker process scope and sibling claims.
 */
export function createClaimedJobTracker(): ClaimedJobTracker {
  const activeJobs = new Set<ActiveClaimedJob>();

  function run<A>(
    work: (
      context: ClaimedJobContext,
    ) => Effect.Effect<A, unknown, Scope.Scope>,
    options?: {
      signal?: AbortSignal;
      onRelinquish?: (exit: Exit.Exit<A, unknown>) => void | Promise<void>;
    },
  ): Promise<A> {
    const controller = new AbortController();
    const externalSignal = options?.signal;
    const onExternalAbort = () => {
      if (!controller.signal.aborted) {
        controller.abort(externalSignal?.reason);
      }
    };
    if (externalSignal) {
      if (externalSignal.aborted) {
        onExternalAbort();
      } else {
        externalSignal.addEventListener("abort", onExternalAbort, {
          once: true,
        });
      }
    }

    let markDone = () => {};
    const done = new Promise<void>((resolve) => {
      markDone = resolve;
    });
    const activeJob: ActiveClaimedJob = { controller, done };
    activeJobs.add(activeJob);

    const scopedEffect = Effect.scoped(
      Effect.gen(function* () {
        const jobScope = yield* Scope.Scope;
        if (options?.onRelinquish) {
          const onRelinquish = options.onRelinquish;
          yield* Scope.addFinalizerExit(jobScope, (exit) =>
            Exit.isSuccess(exit)
              ? Effect.void
              : toSafeFinalizerEffect(() =>
                  onRelinquish(exit as Exit.Exit<A, unknown>),
                ),
          );
        }
        const context: ClaimedJobContext = {
          scope: jobScope,
          signal: controller.signal,
          addFinalizer(cleanup) {
            const finalizer = (exit: Exit.Exit<unknown, unknown>) =>
              toSafeFinalizerEffect(() => cleanup(exit));
            if (jobScope.state._tag === "Closed") {
              void Effect.runPromise(
                Scope.addFinalizerExit(jobScope, finalizer),
              );
              return;
            }
            Effect.runSync(Scope.addFinalizerExit(jobScope, finalizer));
          },
        };
        // Yield once so callers storing the returned promise finish assignment
        // before synchronous throws or immediate finalizers execute.
        yield* Effect.yieldNow;
        return yield* work(context);
      }),
    );

    return Effect.runPromiseExit(scopedEffect, {
      signal: controller.signal,
    }).then((exit) => {
      externalSignal?.removeEventListener("abort", onExternalAbort);
      activeJobs.delete(activeJob);
      markDone();
      return unwrapWorkerJobExit(exit);
    });
  }

  return {
    get size() {
      return activeJobs.size;
    },
    run,
    runPromise(work, options) {
      return run(
        (context) =>
          Effect.tryPromise({
            try: () => work(context),
            catch: (error) => error,
          }),
        options,
      );
    },
    async drain() {
      while (activeJobs.size > 0) {
        const pending = [...activeJobs].map((job) => job.done);
        await Promise.allSettled(pending);
      }
    },
    async interruptAll() {
      const pending = [...activeJobs];
      for (const job of pending) {
        if (!job.controller.signal.aborted) {
          job.controller.abort(new WorkerJobInterruptedError());
        }
      }
      await Promise.allSettled(pending.map((job) => job.done));
    },
  };
}

export function runExclusiveLockEffect<Result>(
  lock: BackgroundWorkerLockServiceInterface,
  params: {
    lockName: string;
    onClientError: (error: Error) => void;
    job: () => Promise<Result>;
  },
): Effect.Effect<ExclusiveRunResult<Result>, unknown> {
  if (lock.runExclusiveEffect) {
    return lock.runExclusiveEffect({
      lockName: params.lockName,
      onClientError: params.onClientError,
      job: () =>
        Effect.tryPromise({
          try: () => params.job(),
          catch: (error) => error,
        }),
    });
  }
  return Effect.tryPromise({
    try: () => lock.runExclusive(params),
    catch: (error) => error,
  });
}
