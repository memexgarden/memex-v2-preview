import { Effect, Semaphore } from "effect";
import { RequestCancelledError, runBoundaryEffect } from "./boundary-effect";
import type { BackgroundWorkerActivityReporter } from "../../background-workers/types";

export class WorkerStoppingError extends Error {
  constructor() {
    super("Background workers are stopping");
    this.name = "WorkerStoppingError";
  }
}

/** True for work that a stop refused or cut short. The next start resumes it. */
export function isWorkerStop(error: unknown): boolean {
  return (
    error instanceof WorkerStoppingError ||
    error instanceof RequestCancelledError
  );
}

interface DirectWorkCall<Input, Result> {
  input: Input;
  started: boolean;
  promise: Promise<Result>;
}

export interface DirectWork<Input, Result> {
  /**
   * Does the work now, or when a slot is free. A call for a key that waits
   * joins it with the newer input. A call for a key that runs starts one more
   * run after it, so a change made during the run is never missed.
   */
  submit(input: Input): Promise<Result>;
  /** Interrupts all work and waits until it ends. Startup recovery resumes it. */
  stop(): Promise<void>;
}

/** Runs direct calls in this process, with a limit and without a queue table. */
export function createDirectWork<Input, Result>(deps: {
  runnerName: string;
  concurrency: number;
  keyOf: (input: Input) => string;
  run: (input: Input) => Effect.Effect<Result, unknown>;
  activity?: BackgroundWorkerActivityReporter;
}): DirectWork<Input, Result> {
  const slots = Semaphore.makeUnsafe(deps.concurrency);
  const latest = new Map<string, DirectWorkCall<Input, Result>>();
  const active = new Set<Promise<Result>>();
  const controller = new AbortController();

  function begin(
    input: Input,
    previous: Promise<Result> | undefined,
  ): DirectWorkCall<Input, Result> {
    const finishCheck = deps.activity?.beginWorkCheck(deps.runnerName);
    const call = { input, started: false } as DirectWorkCall<Input, Result>;
    const work = Effect.gen(function* () {
      if (previous) {
        yield* Effect.promise(() => previous.catch(() => undefined));
      }
      return yield* slots.withPermit(
        Effect.suspend(() => {
          call.started = true;
          return deps.run(call.input);
        }),
      );
    });
    call.promise = runBoundaryEffect(work, {
      signal: controller.signal,
    }).finally(() => {
      active.delete(call.promise);
      const key = deps.keyOf(call.input);
      if (latest.get(key) === call) latest.delete(key);
      finishCheck?.({ didWork: true });
    });
    active.add(call.promise);
    return call;
  }

  return {
    submit(input) {
      if (controller.signal.aborted)
        return Promise.reject(new WorkerStoppingError());
      const key = deps.keyOf(input);
      const current = latest.get(key);
      if (current && !current.started) {
        current.input = input;
        return current.promise;
      }
      const call = begin(input, current?.promise);
      latest.set(key, call);
      return call.promise;
    },
    async stop() {
      controller.abort();
      await Promise.allSettled(active);
    },
  };
}
