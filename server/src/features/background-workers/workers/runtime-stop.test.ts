import { Effect } from "effect";
import http from "node:http";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createDirectWork } from "../../core/utils/direct-work";
import {
  SERVICE_TOKEN,
  stubWorkerEnvironment,
  useOwnTempFolder,
} from "../../media-transcription/workers/test-media-transcription-server";
import {
  RUN_TOKEN,
  createGate,
  expectLog,
  post,
  registerRunner,
  sentryReports,
  setUpRuntimeTests,
  startRuntime,
} from "./test-background-workers-runtime";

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

type Signal = "SIGINT" | "SIGTERM";

/** Records the exit of the process, and gives the runtime its signals. */
function watchProcess() {
  const before = new Set([
    ...process.listeners("SIGINT"),
    ...process.listeners("SIGTERM"),
  ]);
  const exit = vi
    .spyOn(process, "exit")
    .mockImplementation((() => undefined) as unknown as typeof process.exit);
  onTestFinished(() => exit.mockRestore());
  const added = (signal: Signal) =>
    process.listeners(signal).filter((listener) => !before.has(listener));
  return {
    exit,
    /** As Node: a signal without a listener ends the process at once. */
    send(signal: Signal) {
      const listeners = process.rawListeners(signal).filter((listener) => {
        const original = (listener as { listener?: unknown }).listener;
        return !before.has((original ?? listener) as NodeJS.SignalsListener);
      });
      expect(listeners).toHaveLength(1);
      (listeners[0] as NodeJS.SignalsListener)(signal);
    },
    waitForListeners: () =>
      vi.waitFor(() => expect(added("SIGTERM")).toHaveLength(1)),
  };
}

function setSearchPool(end: () => void) {
  Object.assign(globalThis, {
    [Symbol.for("memex.searchPgDirectPool")]: { end: async () => end() },
  });
}

/** A runner with the real direct work, whose items wait until a stop. */
function registerDirectRunner(name: string, run: Effect.Effect<unknown>) {
  const work = createDirectWork({
    runnerName: name,
    concurrency: 1,
    keyOf: (payload: { id: string }) => payload.id,
    run: () => run,
  });
  registerRunner(name, {
    run: (payload) => work.submit(payload as { id: string }),
    stop: () => work.stop(),
  });
}

describe("background workers stop", () => {
  it("ends all work before the pool, the process lock and the server", async () => {
    const events: string[] = [];
    const running = createGate();
    const finish = createGate();
    const { exit, send } = watchProcess();
    setSearchPool(() => events.push("pool closed"));
    registerRunner("alpha", {
      stop: async () => void events.push("alpha stopped"),
      run: async () => {
        running.open();
        await finish.opened;
        events.push("run ended");
      },
    });
    registerRunner("beta", {
      stop: async () => void events.push("beta stopped"),
    });
    const origin = await startRuntime(["alpha", "beta"], {
      waitForPredecessor: Effect.asVoid(
        Effect.acquireRelease(Effect.void, () =>
          Effect.sync(() => void events.push("lock released")),
        ),
      ),
    });
    const accepted = await post(`${origin}/run/alpha`, { token: RUN_TOKEN });
    expect(accepted.status).toBe(202);
    await running.opened;

    send("SIGTERM");
    await vi.waitFor(() => expect(events).toHaveLength(2));
    // systemd and the launcher both signal the process.
    send("SIGTERM");
    const refused = await fetch(`${origin}/ping`);
    expect(refused.status).toBe(503);
    expect(events).toEqual(["beta stopped", "alpha stopped"]);
    expect(exit).not.toHaveBeenCalled();

    finish.open();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(events).toEqual([
      "beta stopped",
      "alpha stopped",
      "run ended",
      "pool closed",
      "lock released",
    ]);
    await expect(fetch(`${origin}/ping`)).rejects.toThrow();
  });

  it("starts no waiting work of one runner while another still drains", async () => {
    const drained = createGate();
    const isDraining = createGate();
    const { exit, send } = watchProcess();
    let starts = 0;
    let interrupted = 0;
    registerDirectRunner(
      "direct",
      Effect.suspend(() => {
        starts += 1;
        return Effect.never;
      }).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            interrupted += 1;
          }),
        ),
      ),
    );
    registerRunner("slow", {
      stop: () => {
        isDraining.open();
        return drained.opened;
      },
    });
    const origin = await startRuntime(["direct", "slow"]);
    for (const id of ["one", "two"]) {
      await post(`${origin}/run/direct`, {
        token: RUN_TOKEN,
        body: JSON.stringify({ id }),
      });
    }
    await vi.waitFor(() => expect(starts).toBe(1));

    send("SIGTERM");
    await isDraining.opened;
    await vi.waitFor(() => expect(interrupted).toBe(1));
    expect(exit).not.toHaveBeenCalled();

    drained.open();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(starts).toBe(1);
  });

  it("answers 503, not success, for a run that the stop cuts", async () => {
    const running = createGate();
    const { exit, send } = watchProcess();
    registerDirectRunner(
      "direct",
      Effect.sync(running.open).pipe(Effect.andThen(Effect.never)),
    );
    const origin = await startRuntime(["direct"]);
    const answer = post(`${origin}/run/direct?wait=true`, {
      token: RUN_TOKEN,
      body: JSON.stringify({ id: "one" }),
    });
    await running.opened;

    send("SIGTERM");
    const response = await answer;
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ runnerName: "direct" });
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  });

  it.each(["/run/pdf-ingestion", "/pdf/initialize"])(
    "starts no work for %s when its body arrives after the stop",
    async (path) => {
      const work = vi.fn(async () => ({}));
      const { exit, send } = watchProcess();
      registerRunner("pdf-ingestion", { run: work, initializeSource: work });
      const origin = await startRuntime(["pdf-ingestion"]);
      const request = http.request(`${origin}${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${RUN_TOKEN}`,
          "content-length": 2,
          expect: "100-continue",
        },
      });
      const answered = new Promise<http.IncomingMessage>((resolve, reject) => {
        request.once("response", resolve);
        request.once("error", reject);
      });
      const isReadingBody = new Promise((resolve) =>
        request.once("continue", resolve),
      );
      request.flushHeaders();
      await isReadingBody;

      send("SIGTERM");
      request.end("{}");
      const response = await answered;
      response.resume();
      expect(response.statusCode).toBe(503);
      expect(work).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    },
  );

  it("waits for the runner that starts, and starts no other", async () => {
    const starting = createGate();
    const finishStart = createGate();
    const events: string[] = [];
    const { exit, send } = watchProcess();
    setSearchPool(() => events.push("pool closed"));
    registerRunner("alpha", {
      start: async () => {
        starting.open();
        await finishStart.opened;
        events.push("alpha started");
      },
    });
    registerRunner("beta", {
      start: async () => void events.push("beta started"),
    });
    await startRuntime(["alpha", "beta"]);
    await starting.opened;

    send("SIGTERM");
    finishStart.open();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(events).toEqual(["alpha started", "pool closed"]);
  });

  it("stops in order also while it creates its runners", async () => {
    const creating = createGate();
    const created = createGate();
    const start = vi.fn(async () => {});
    const { exit, send, waitForListeners } = watchProcess();
    registerRunner("alpha", { start }, async () => {
      creating.open();
      await created.opened;
    });
    const started = startRuntime(["alpha"]);
    await creating.opened;
    await waitForListeners();

    send("SIGTERM");
    created.open();
    await started;
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(start).not.toHaveBeenCalled();
  });

  it("removes the files of the open transcription sessions", async () => {
    stubWorkerEnvironment();
    vi.stubEnv("MEMEX_MEDIA_TRANSCRIPTION_ENABLED", "");
    const temp = useOwnTempFolder();
    onTestFinished(temp.stop);
    const { exit, send } = watchProcess();
    const origin = await startRuntime();
    const session = await post(`${origin}/transcription/start-session`, {
      token: SERVICE_TOKEN,
      body: JSON.stringify({ streamSource: true }),
    });
    expect(session.status).toBe(200);
    expect(temp.list()).toHaveLength(1);

    send("SIGTERM");
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(temp.list()).toEqual([]);
  });

  it("exits at its time limit and names what still runs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => log.mockRestore());
    const running = createGate();
    const { exit, send } = watchProcess();
    const poolClosed = vi.fn();
    setSearchPool(poolClosed);
    registerRunner("alpha", {
      stop: () => new Promise<void>(() => {}),
      run: async () => {
        running.open();
        await new Promise<void>(() => {});
      },
    });
    const origin = await startRuntime(["alpha"]);
    await post(`${origin}/run/alpha`, { token: RUN_TOKEN });
    await running.opened;

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      send("SIGTERM");
      await vi.advanceTimersByTimeAsync(8_999);
      expect(exit).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(exit).toHaveBeenCalledWith(0);
    } finally {
      vi.useRealTimers();
    }
    expect(poolClosed).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      "[background-workers] runtime stop reached its time limit",
      {
        step: "runners",
        runners: ["alpha"],
        runs: ["alpha"],
        openRequestCount: 0,
      },
    );
  });

  it("exits at its time limit also when the process lock cannot end", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => log.mockRestore());
    const { exit, send } = watchProcess();
    const locked = createGate();
    await startRuntime([], {
      waitForPredecessor: Effect.acquireRelease(
        Effect.sync(locked.open),
        () => Effect.never,
      ),
    });
    await locked.opened;

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      send("SIGTERM");
      await vi.advanceTimersByTimeAsync(9_000);
      expect(exit).toHaveBeenCalledWith(0);
    } finally {
      vi.useRealTimers();
    }
    expect(log).toHaveBeenCalledWith(
      "[background-workers] runtime stop reached its time limit",
      { step: "process lock", runners: [], runs: [], openRequestCount: 0 },
    );
  });

  it("exits also when a runner cannot stop", async () => {
    expectLog("error", "runner stop failed");
    const { exit, send } = watchProcess();
    const stopped: string[] = [];
    registerRunner("alpha", { stop: async () => void stopped.push("alpha") });
    registerRunner("broken", {
      stop: async () => {
        throw new Error("no database");
      },
    });
    await startRuntime(["alpha", "broken"]);
    send("SIGINT");
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(stopped).toEqual(["alpha"]);
  });
});

describe("background worker requests", () => {
  it("continues a run when its caller disconnects", async () => {
    const running = createGate();
    const finish = createGate();
    const ended = createGate();
    registerRunner("alpha", {
      run: async () => {
        running.open();
        await finish.opened;
        ended.open();
      },
    });
    const origin = await startRuntime(["alpha"]);
    const caller = new AbortController();
    const waiting = post(`${origin}/run/alpha?wait=true`, {
      token: RUN_TOKEN,
      signal: caller.signal,
    });
    await running.opened;
    caller.abort();
    await expect(waiting).rejects.toThrow();
    finish.open();
    await ended.opened;
  });

  it("answers when a runner throws at once and when the host is invalid", async () => {
    registerRunner("alpha", {
      run: () => {
        throw new Error("no payload");
      },
    });
    const origin = await startRuntime(["alpha"]);
    const failed = await post(`${origin}/run/alpha?wait=true`, {
      token: RUN_TOKEN,
    });
    expect(failed.status).toBe(500);
    expect(await failed.json()).toMatchObject({ error: "no payload" });

    const status = await new Promise((resolve, reject) => {
      http
        .get(`${origin}/ping`, { headers: { host: "a b" } }, (response) => {
          response.resume();
          resolve(response.statusCode);
        })
        .once("error", reject);
    });
    expect(status).toBe(400);
    expect(sentryReports).toEqual([]);
  });
});
