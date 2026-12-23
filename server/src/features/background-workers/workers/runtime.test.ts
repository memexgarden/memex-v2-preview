import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  RUN_TOKEN,
  STORAGE_TOKEN,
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

describe("background worker process errors", () => {
  it("logs and reports each process error one time", async () => {
    const { installBackgroundWorkerProcessErrorHandlers } =
      await import("./process-error-handlers");
    const { createBackgroundWorkersRuntimeDependencies } =
      await import("./runtime-dependencies");
    const { captureException } = createBackgroundWorkersRuntimeDependencies();
    const processLike = new EventEmitter();
    const install = () =>
      installBackgroundWorkerProcessErrorHandlers({
        processLike: processLike as unknown as NodeJS.Process,
        captureException,
      });
    expect(install()).toBe(true);
    expect(install()).toBe(false);

    expectLog("error", "unhandled promise rejection");
    processLike.emit(
      "unhandledRejection",
      { code: "PGRST000", details: "no connection" },
      Promise.resolve(),
    );
    await vi.waitFor(() => expect(sentryReports).toHaveLength(1));
    expect(sentryReports[0]).toMatchObject({
      error: {
        message: '{"code":"PGRST000","details":"no connection"}',
        code: "PGRST000",
        details: "no connection",
      },
      options: {
        context: "background-workers.unhandled-rejection",
        extras: { promiseType: "Promise" },
      },
    });

    expectLog("error", "uncaught exception monitor");
    const error = new Error("broken worker");
    processLike.emit("uncaughtExceptionMonitor", error, "uncaughtException");
    await vi.waitFor(() => expect(sentryReports).toHaveLength(2));
    expect(sentryReports[1]).toEqual({
      error,
      options: {
        context: "background-workers.uncaught-exception",
        extras: { origin: "uncaughtException" },
      },
    });
  });
});

describe("background workers runtime", () => {
  it("reports its runners and gives the request ID back", async () => {
    registerRunner("alpha");
    registerRunner("beta");
    const origin = await startRuntime(["alpha", "alpha"]);

    const ping = await fetch(`${origin}/ping`, {
      headers: { "x-request-id": "request-1" },
    });
    expect(ping.status).toBe(200);
    expect(ping.headers.get("x-request-id")).toBe("request-1");
    expect(await ping.json()).toEqual({
      ok: true,
      enabledRunnerNames: ["alpha"],
      availableRunnerNames: ["alpha", "beta"],
    });

    const runners = await fetch(`${origin}/runners`);
    expect(runners.headers.get("x-request-id")).toBeTruthy();
    expect(await runners.json()).toEqual({
      enabledRunnerNames: ["alpha"],
      availableRunnerNames: ["alpha", "beta"],
    });

    const unknown = await fetch(`${origin}/unknown`);
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "Not found" });
  });

  it("does not start with an unknown runner", async () => {
    registerRunner("alpha");
    await expect(startRuntime(["alpha", "missing"])).rejects.toThrow(
      "Unknown background runner(s): missing",
    );
  });

  it("answers 503 on runner routes until each runner has started", async () => {
    let finishStart = () => {};
    const started = new Promise<void>((resolve) => {
      finishStart = resolve;
    });
    let origin = "";
    let markListening = () => {};
    const listening = new Promise<void>((resolve) => {
      markListening = resolve;
    });
    registerRunner("alpha", {
      start: () => {
        markListening();
        return started;
      },
    });
    vi.stubEnv("MEDIA_TRANSCRIPTION_SERVICE_URL", "");

    const starting = startRuntime(["alpha"]);
    await listening;
    // The runtime publishes its listener address before the runners start.
    origin = new URL(process.env.MEDIA_TRANSCRIPTION_SERVICE_URL ?? "").origin;
    for (const path of ["/ping", "/runners"]) {
      const response = await fetch(`${origin}${path}`);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: "Background workers are starting",
      });
    }
    expect(
      (await post(`${origin}/run/alpha`, { token: RUN_TOKEN })).status,
    ).toBe(503);
    expect((await fetch(`${origin}/unknown`)).status).toBe(404);

    finishStart();
    await starting;
    expect((await fetch(`${origin}/ping`)).status).toBe(200);
  });

  it("stops the started runners in reverse order when a start fails", async () => {
    const stopped: string[] = [];
    registerRunner("alpha", { stop: async () => void stopped.push("alpha") });
    registerRunner("beta", { stop: async () => void stopped.push("beta") });
    registerRunner("broken", {
      start: async () => {
        throw new Error("no queue");
      },
      stop: async () => void stopped.push("broken"),
    });
    await expect(startRuntime(["alpha", "beta", "broken"])).rejects.toThrow(
      "no queue",
    );
    expect(stopped).toEqual(["broken", "beta", "alpha"]);
  });

  it("rejects each protected route without its own token", async () => {
    expectLog("warn", "unauthorized pdf initialize request");
    expectLog("warn", "unauthorized run request");
    expectLog("warn", "unauthorized image render request");
    registerRunner("pdf-ingestion", { initializeSource: async () => ({}) });
    const origin = await startRuntime(["pdf-ingestion"]);
    for (const [path, wrongToken] of [
      ["/pdf/initialize", STORAGE_TOKEN],
      ["/run/pdf-ingestion", STORAGE_TOKEN],
      ["/image/render", RUN_TOKEN],
      ["/internal/storage-quota", RUN_TOKEN],
    ] as const) {
      for (const token of [undefined, wrongToken]) {
        const response = await post(`${origin}${path}`, { token });
        expect(response.status, path).toBe(401);
        expect(response.headers.get("x-request-id")).toBe("request-1");
        expect(await response.json()).toEqual({ error: "Unauthorized" });
      }
    }
  });

  it("rejects an empty bearer token when no token is configured", async () => {
    expectLog("warn", "unauthorized run request");
    expectLog("warn", "unauthorized image render request");
    vi.stubEnv("BACKGROUND_WORKER_SERVICE_TOKEN", "");
    vi.stubEnv("MEMEX_STORAGE_WORKER_TOKEN", "");
    registerRunner("alpha");
    const origin = await startRuntime(["alpha"]);
    for (const path of ["/run/alpha", "/image/render"]) {
      const response = await fetch(`${origin}${path}`, {
        method: "POST",
        headers: { authorization: "Bearer " },
      });
      expect(response.status, path).toBe(401);
    }
  });

  describe("/run", () => {
    it("runs a job in the background", async () => {
      const payloads: unknown[] = [];
      let finishRun = (_result: unknown) => {};
      registerRunner("alpha", {
        run: (payload) => {
          payloads.push(payload);
          return new Promise((resolve) => {
            finishRun = resolve;
          });
        },
      });
      const origin = await startRuntime(["alpha"]);
      const url = `${origin}/run/alpha`;

      const first = await post(url, { token: RUN_TOKEN, body: '{"job":1}' });
      expect(first.status).toBe(202);
      expect(await first.json()).toEqual({
        accepted: true,
        mode: "async",
        runnerName: "alpha",
        activeRuns: 1,
      });
      finishRun({});
      const second = await post(url, { token: RUN_TOKEN, body: "" });
      expect(await second.json()).toMatchObject({ activeRuns: 1 });
      expect(payloads).toEqual([{ job: 1 }, {}]);
    });

    it("waits for the result when the caller asks for it", async () => {
      registerRunner("alpha", { run: async (payload) => ({ got: payload }) });
      registerRunner("broken", {
        run: async () => {
          throw new Error("job failed");
        },
      });
      const origin = await startRuntime(["alpha", "broken"]);

      const done = await post(`${origin}/run/alpha?wait=true`, {
        token: RUN_TOKEN,
        body: '{"job":1}',
      });
      expect(done.status).toBe(200);
      expect(await done.json()).toEqual({
        ok: true,
        runnerName: "alpha",
        result: { got: { job: 1 } },
      });

      const failed = await post(`${origin}/run/broken?wait=true`, {
        token: RUN_TOKEN,
      });
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({
        error: "job failed",
        runnerName: "broken",
      });
    });

    it("rejects a disabled runner and an invalid body", async () => {
      expectLog("warn", "run request for disabled runner");
      expectLog("warn", "invalid run payload");
      registerRunner("alpha");
      registerRunner("beta");
      const origin = await startRuntime(["alpha"]);

      const disabled = await post(`${origin}/run/beta`, { token: RUN_TOKEN });
      expect(disabled.status).toBe(404);
      expect(await disabled.json()).toEqual({
        error: "Runner not enabled: beta",
        enabledRunnerNames: ["alpha"],
      });

      for (const [body, error] of [
        ["{", "Invalid JSON body"],
        [`"${"a".repeat(1_000_000)}"`, "Request body too large"],
      ] as const) {
        const invalid = await post(`${origin}/run/alpha`, {
          token: RUN_TOKEN,
          body,
        });
        expect(invalid.status).toBe(400);
        expect(await invalid.json()).toEqual({ error });
      }
    });
  });

  describe("/pdf/initialize", () => {
    it("gives the runner result", async () => {
      registerRunner("pdf-ingestion", {
        initializeSource: async (payload) => ({ got: payload }),
      });
      const origin = await startRuntime(["pdf-ingestion"]);
      const response = await post(`${origin}/pdf/initialize`, {
        token: RUN_TOKEN,
        body: '{"source":1}',
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        ok: true,
        result: { got: { source: 1 } },
      });
    });

    it("answers 404 when the PDF runner is not enabled", async () => {
      registerRunner("alpha");
      const origin = await startRuntime(["alpha"]);
      const response = await post(`${origin}/pdf/initialize`, {
        token: RUN_TOKEN,
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: "PDF ingestion runner is not enabled",
        enabledRunnerNames: ["alpha"],
      });
    });

    it("answers 402 without a report when the user has no credits", async () => {
      registerRunner("pdf-ingestion", {
        initializeSource: async () => {
          throw Object.assign(new Error("No credits"), {
            errorCode: "SAVE_CONTENT_INSUFFICIENT_CREDITS",
          });
        },
      });
      const origin = await startRuntime(["pdf-ingestion"]);
      const response = await post(`${origin}/pdf/initialize`, {
        token: RUN_TOKEN,
      });
      expect(response.status).toBe(402);
      expect(await response.json()).toEqual({
        ok: false,
        error: "No credits",
        errorCode: "SAVE_CONTENT_INSUFFICIENT_CREDITS",
      });
      expect(sentryReports).toEqual([]);
    });

    it("answers 500 with the details of a database error and reports it", async () => {
      expectLog("error", "pdf initialize failed");
      const databaseError = {
        message: "duplicate key",
        code: "23505",
        details: "row 1",
        hint: null,
      };
      registerRunner("pdf-ingestion", {
        initializeSource: () => Promise.reject(databaseError),
      });
      const origin = await startRuntime(["pdf-ingestion"]);
      const response = await post(`${origin}/pdf/initialize`, {
        token: RUN_TOKEN,
      });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        ok: false,
        error: "duplicate key",
        errorDetails: databaseError,
      });
      await vi.waitFor(() => expect(sentryReports).toHaveLength(1));
      expect(sentryReports[0]?.error).toBeInstanceOf(Error);
      expect(sentryReports[0]).toMatchObject({
        error: { message: "duplicate key", code: "23505" },
        options: {
          context: "background-workers.pdf-initialize",
          extras: { requestId: "request-1" },
        },
      });
    });
  });
});
