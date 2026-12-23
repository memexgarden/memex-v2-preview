import { Cause, Effect, Exit } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BackgroundWorkerLockService,
  type AdvisoryLockClient,
} from "../services/background-worker-lock-service";
import {
  WorkerJobInterruptedError,
  createClaimedJobTracker,
  createWorkerScope,
  isWorkerJobInterruptedError,
  runExclusiveLockEffect,
} from "./worker-scopes";

describe("worker and job Effect scopes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("closes process finalizers in reverse order and isolates finalizer errors", async () => {
    const scope = createWorkerScope();
    const events: string[] = [];
    const errors: unknown[] = [];

    await scope.registerFinalizer(() => {
      events.push("server-close");
    });
    await scope.registerFinalizer(() => {
      events.push("pool-close");
    });
    await scope.registerFinalizer(
      () => {
        events.push("runner-alpha-stop");
        throw new Error("stop error");
      },
      (error) => {
        errors.push(error);
      },
    );
    await scope.registerFinalizer(() => {
      events.push("runner-beta-stop");
    });

    await scope.close();
    expect(scope.isStopping).toBe(true);
    expect(events).toEqual([
      "runner-beta-stop",
      "runner-alpha-stop",
      "pool-close",
      "server-close",
    ]);
    expect(errors).toHaveLength(1);

    // Late registration after close runs immediately so racing acquisitions do not leak.
    await scope.registerFinalizer(() => {
      events.push("late-listen-close");
    });
    expect(events.at(-1)).toBe("late-listen-close");
  });

  it("clears registered timers and interrupts idle sleeps when the worker scope closes", async () => {
    vi.useFakeTimers();
    const scope = createWorkerScope();
    const ticks: string[] = [];

    scope.registerInterval({
      delayMs: 1_000,
      callback: () => ticks.push("interval"),
    });
    scope.registerTimeout({
      delayMs: 500,
      callback: () => ticks.push("timeout"),
    });
    const sleepPromise = scope.sleepInterruptible(60_000);
    expect(vi.getTimerCount()).toBe(3);

    await scope.close();
    expect(await sleepPromise).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(120_000);
    expect(ticks).toEqual([]);
  });

  it("gives each claimed job its own Effect scope separate from the worker scope and siblings", async () => {
    const processScope = createWorkerScope();
    const jobs = createClaimedJobTracker();
    const events: string[] = [];

    let releaseSecond = () => {};
    const secondReady = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });

    let firstScopeRef: unknown;
    let secondScopeRef: unknown;

    const first = jobs.runPromise(async (job) => {
      firstScopeRef = job.scope;
      job.addFinalizer(() => {
        events.push("claim-1:released");
      });
      events.push("claim-1:done");
      return "one";
    });

    const second = jobs.runPromise(async (job) => {
      secondScopeRef = job.scope;
      job.addFinalizer(() => {
        events.push("claim-2:released");
      });
      await secondReady;
      events.push("claim-2:done");
      return "two";
    });

    expect(await first).toBe("one");
    expect(firstScopeRef).not.toBe(processScope.scope);
    expect(secondScopeRef).not.toBe(processScope.scope);
    expect(firstScopeRef).not.toBe(secondScopeRef);
    // Claim 1 closed its own scope immediately while claim 2 and processScope stay open.
    expect(events).toEqual(["claim-1:done", "claim-1:released"]);
    expect(jobs.size).toBe(1);
    expect(processScope.isStopping).toBe(false);

    releaseSecond();
    expect(await second).toBe("two");
    expect(events).toEqual([
      "claim-1:done",
      "claim-1:released",
      "claim-2:done",
      "claim-2:released",
    ]);
    expect(jobs.size).toBe(0);
    await processScope.close();
  });

  it("relinquishes cleanly and never records a false success on interruption", async () => {
    const jobs = createClaimedJobTracker();
    const events: string[] = [];
    let markStarted = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });

    const jobPromise = jobs.run(
      (job) =>
        Effect.gen(function* () {
          job.addFinalizer((exit) => {
            events.push(
              Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
                ? "finalizer:interrupted"
                : "finalizer:other",
            );
          });
          markStarted();
          return yield* Effect.never;
        }),
      {
        onRelinquish: (exit) => {
          events.push(
            Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
              ? "relinquish:interrupted"
              : "relinquish:other",
          );
        },
      },
    );

    await started;
    expect(jobs.size).toBe(1);

    await jobs.interruptAll();
    const outcome = await jobPromise.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBeInstanceOf(WorkerJobInterruptedError);
      expect(isWorkerJobInterruptedError(outcome.error)).toBe(true);
    }
    expect(events).toEqual(["finalizer:interrupted", "relinquish:interrupted"]);
    expect(jobs.size).toBe(0);
  });

  it("releases the Postgres advisory lock session when an exclusive job is interrupted", async () => {
    const calls: string[] = [];
    let markInJob = () => {};
    const inJob = new Promise<void>((resolve) => {
      markInJob = resolve;
    });
    const client: AdvisoryLockClient = {
      on: () => calls.push("on"),
      connect: async () => calls.push("connect"),
      query: async () => {
        calls.push("lock");
        return { rows: [{ acquired: true }] };
      },
      end: async () => {
        calls.push("end");
      },
    };
    const lock = new BackgroundWorkerLockService({
      createClient: () => client,
    });
    const jobs = createClaimedJobTracker();

    const running = jobs.run(() =>
      runExclusiveLockEffect(lock, {
        lockName: "scoped-lock",
        onClientError: () => calls.push("client-error"),
        job: () =>
          new Promise<string>(() => {
            calls.push("job");
            markInJob();
          }),
      }),
    );

    await inJob;
    await jobs.interruptAll();

    await expect(running).rejects.toBeInstanceOf(WorkerJobInterruptedError);
    expect(calls).toEqual(["on", "connect", "lock", "job", "end"]);
  });
});
