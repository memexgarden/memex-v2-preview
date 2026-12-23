import { EventEmitter } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createAutoTaggingBackfillRunner } from "./runners/auto-tagging-backfill";
import { createUserDataMigrationRunner } from "./runners/user-data-migration";
import { createXHistoryImportRunner } from "./runners/x-history-import";
import {
  RUN_TOKEN,
  expectLog,
  post,
  registerRunner,
  setUpRuntimeTests,
} from "./test-background-workers-runtime";
import { WorkerJobInterruptedError } from "./worker-scopes";

vi.mock(
  "./registry",
  async () =>
    (await import("./test-background-workers-runtime")).testRegistryModule,
);

vi.mock(
  "../../error-handling/services/backend-sentry-service.js",
  async () =>
    (await import("./test-background-workers-runtime")).testSentryModule,
);

setUpRuntimeTests();

const SEARCH_PG_DIRECT_POOL_GLOBAL_KEY = Symbol.for("memex.searchPgDirectPool");

describe("background workers runtime scopes", () => {
  it("shuts down in order: stops signals/runners in reverse, drains active jobs, closes pool and server", async () => {
    const events: string[] = [];
    const processSignals = new EventEmitter();
    const onExit = vi.fn();

    let finishActiveJob = () => {};
    const activeJobDone = new Promise<void>((resolve) => {
      finishActiveJob = resolve;
    });
    let markJobStarted = () => {};
    const jobStarted = new Promise<void>((resolve) => {
      markJobStarted = resolve;
    });

    registerRunner("alpha", {
      stop: async () => {
        events.push("stop:alpha");
      },
      run: async () => {
        markJobStarted();
        await activeJobDone;
        events.push("job:alpha-finished");
        return { ok: true };
      },
    });
    registerRunner("beta", {
      stop: async () => {
        events.push("stop:beta");
      },
    });

    const globalWithPool = globalThis as typeof globalThis & {
      [SEARCH_PG_DIRECT_POOL_GLOBAL_KEY]?: { end: () => Promise<void> };
    };
    globalWithPool[SEARCH_PG_DIRECT_POOL_GLOBAL_KEY] = {
      end: async () => {
        events.push("close:pg-pool");
      },
    };

    vi.stubEnv("ENABLED_BACKGROUND_RUNNERS", "alpha,beta");
    expectLog("info", "", 0);
    const { createBackgroundWorkersRuntime } = await import("./runtime");
    const runtime = await createBackgroundWorkersRuntime({
      port: 0,
      processSignals,
      onExit,
    });
    const origin = `http://127.0.0.1:${(runtime.server.address() as AddressInfo).port}`;

    expect(processSignals.listenerCount("SIGINT")).toBe(1);
    expect(processSignals.listenerCount("SIGTERM")).toBe(1);

    const accepted = await post(`${origin}/run/alpha`, { token: RUN_TOKEN });
    expect(accepted.status).toBe(202);
    await jobStarted;
    expect(runtime.getActiveRunCount()).toBe(1);

    processSignals.emit("SIGTERM");

    await vi.waitFor(() => expect(events).toEqual(["stop:beta", "stop:alpha"]));
    expect(runtime.isStopping()).toBe(true);
    expect(processSignals.listenerCount("SIGINT")).toBe(0);
    expect(processSignals.listenerCount("SIGTERM")).toBe(0);

    // New requests are rejected immediately while active work drains.
    const duringShutdown = await fetch(`${origin}/ping`);
    expect(duringShutdown.status).toBe(503);
    expect(await duringShutdown.json()).toEqual({
      error: "Background workers are stopping",
    });

    // Pool and server stay open until the active job scope finishes.
    expect(events).not.toContain("close:pg-pool");
    expect(runtime.server.listening).toBe(true);

    finishActiveJob();
    await vi.waitFor(() => expect(onExit).toHaveBeenCalledWith(0));
    expect(events).toEqual([
      "stop:beta",
      "stop:alpha",
      "job:alpha-finished",
      "close:pg-pool",
    ]);
    expect(runtime.server.listening).toBe(false);
    expect(runtime.getActiveRunCount()).toBe(0);
  });

  it("keeps a /run job alive when the HTTP caller disconnects and never returns 200 on interruption", async () => {
    const processSignals = new EventEmitter();
    let finishJob = () => {};
    let completed = false;
    let markStarted = () => {};
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });

    registerRunner("alpha", {
      run: async () => {
        markStarted();
        await new Promise<void>((resolve) => {
          finishJob = resolve;
        });
        completed = true;
        return { done: true };
      },
    });
    registerRunner("interrupted", {
      run: async () => {
        throw new WorkerJobInterruptedError("shutdown interrupted claim");
      },
    });

    vi.stubEnv("ENABLED_BACKGROUND_RUNNERS", "alpha,interrupted");
    expectLog("info", "", 0);
    const { createBackgroundWorkersRuntime } = await import("./runtime");
    const runtime = await createBackgroundWorkersRuntime({
      port: 0,
      processSignals,
      onExit: vi.fn(),
    });
    const origin = `http://127.0.0.1:${(runtime.server.address() as AddressInfo).port}`;

    try {
      const interruptedResponse = await post(
        `${origin}/run/interrupted?wait=true`,
        { token: RUN_TOKEN },
      );
      expect(interruptedResponse.status).toBe(503);
      expect(await interruptedResponse.json()).toEqual({
        error: "shutdown interrupted claim",
        runnerName: "interrupted",
      });

      const caller = new AbortController();
      const pendingFetch = post(`${origin}/run/alpha?wait=true`, {
        token: RUN_TOKEN,
        signal: caller.signal,
      });
      await started;
      caller.abort();
      await expect(pendingFetch).rejects.toThrow();

      // The worker job continues in its own scope after the HTTP client drops.
      expect(runtime.getActiveRunCount()).toBe(1);
      finishJob();
      await vi.waitFor(() => expect(completed).toBe(true));
      await vi.waitFor(() => expect(runtime.getActiveRunCount()).toBe(0));
    } finally {
      await runtime.shutdown("test-cleanup");
    }
  });
});

describe("runner scope and cleanup behavior", () => {
  it("closes racing LISTEN subscriptions and clears timers on auto-tagging runner stop", async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"],
    });
    try {
      let markSubscribeStarted = () => {};
      const subscribeStarted = new Promise<void>((resolve) => {
        markSubscribeStarted = resolve;
      });
      let resolveSubscribe = () => {};
      const closeAll = vi.fn(async () => []);

      const runner = createAutoTaggingBackfillRunner({
        createDeps: () => ({}) as FunctionHandlerDeps,
        sweepFn: async () => ({
          success: true,
          claimed: 0,
          completed: 0,
          failed: 0,
        }),
        notificationService: {
          subscribe: () => {
            markSubscribeStarted();
            return new Promise<void>((resolve) => {
              resolveSubscribe = resolve;
            });
          },
          closeAll,
        },
        consoleLike: { log: vi.fn(), error: vi.fn() },
      });

      const startPromise = runner.start();
      await subscribeStarted;
      expect(vi.getTimerCount()).toBe(1);
      const stopPromise = runner.stop();
      resolveSubscribe();
      await Promise.all([startPromise, stopPromise]);

      expect(vi.getTimerCount()).toBe(0);
      // closeAll ran during stop AND again after the racing subscribe resolved.
      expect(closeAll.mock.calls.length).toBeGreaterThanOrEqual(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("interrupts idle sleep immediately on user-data-migration stop while draining active batches", async () => {
    vi.stubEnv("USER_DATA_MIGRATION_IDLE_INTERVAL_MS", "60000");
    let markBatchStarted = () => {};
    const batchStarted = new Promise<void>((resolve) => {
      markBatchStarted = resolve;
    });
    let finishBatch = () => {};
    let batchFinished = false;
    let calls = 0;

    const runner = createUserDataMigrationRunner({
      consoleLike: { log: vi.fn(), error: vi.fn() },
      createMigrationLogic: () => ({
        runBatch: async () => {
          calls += 1;
          if (calls === 1) {
            markBatchStarted();
            await new Promise<void>((resolve) => {
              finishBatch = resolve;
            });
            batchFinished = true;
            return { claimed: 1, advanced: 1, failed: 0 };
          }
          return { claimed: 0, advanced: 0, failed: 0 };
        },
        retryFailedContentItems: vi.fn(),
        repairImportedAnnotations: vi.fn(),
        repairMissingAnnotationParents: vi.fn(),
        runFocusedPendingContentItems: vi.fn(),
        migrateStoredPdfContent: vi.fn(),
      }),
    });

    await runner.start();
    await batchStarted;

    // First batch finishes, second batch returns 0 claimed and enters the 60s idle sleep.
    finishBatch();
    await vi.waitFor(() => expect(calls).toBe(2));
    expect(batchFinished).toBe(true);

    const stopStartedAt = Date.now();
    await runner.stop();
    expect(Date.now() - stopStartedAt).toBeLessThan(2_000);
  });

  it("propagates errors from x-history-import run() instead of returning a false success", async () => {
    const runner = createXHistoryImportRunner({
      consoleLike: { error: vi.fn() },
      createLogic: () => ({
        runImportStep: async () => {
          throw new Error("lease expired");
        },
      }),
    });

    await expect(runner.run()).rejects.toThrow("lease expired");
  });
});
