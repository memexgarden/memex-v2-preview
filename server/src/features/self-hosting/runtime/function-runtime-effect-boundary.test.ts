import { Effect } from "effect";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import {
  isRegisteredStreamFunctionName,
  isRegisteredUnaryFunctionName,
} from "~/features/cloud-functions/utils/registry";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { createTestBackendServices } from "~/features/core/tests/test-services";
import { loadSelfHostedServerConfig } from "./config";

const originalEdgeRuntime = Reflect.get(globalThis, "EdgeRuntime");

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  vi.unstubAllEnvs();
  if (originalEdgeRuntime === undefined) {
    Reflect.deleteProperty(globalThis, "EdgeRuntime");
  } else {
    Reflect.set(globalThis, "EdgeRuntime", originalEdgeRuntime);
  }
});

function createRuntimeConfig() {
  return loadSelfHostedServerConfig({
    MEMEX_INSTANCE_ID: "11111111-1111-4111-8111-111111111111",
    MEMEX_PUBLIC_ORIGIN: "http://127.0.0.1:3210",
    MEMEX_SERVER_VERSION: "1.0.0",
    MEMEX_MIN_EXTENSION_VERSION: "1.0.0",
    MEMEX_PUBLISHABLE_KEY: "mx_publishable_test_key",
    MEMEX_API_URL: "http://127.0.0.1:54321",
    MEMEX_SERVICE_ROLE_KEY: "test-service-role-key",
    PROVIDER_RUNTIME_URL: "http://127.0.0.1:8790",
    MEMEX_TRANSCRIPTION_RUNTIME_URL: "http://127.0.0.1:8791",
    MEMEX_CORS_ALLOWED_ORIGINS: "https://memex.garden",
    MEMEX_MAX_REQUEST_BODY_BYTES: "256",
  });
}

async function startSelfHostedFunctionServer(
  logger: MemoryLoggerService,
  config = createRuntimeConfig(),
) {
  vi.stubEnv("MEMEX_API_URL", "http://127.0.0.1:54321");
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "test-service-role-key");
  vi.stubEnv("MEMEX_STORAGE_KEY", "test-storage-key");
  vi.stubEnv("MEMEX_FUNCTIONS_TEST_MODE", "true");

  const { createSelfHostedFunctionRuntime } =
    await import("./function-runtime");
  const runtime = createSelfHostedFunctionRuntime({
    config,
    logger,
    functionNames: {
      isRegisteredUnaryFunctionName,
      isRegisteredStreamFunctionName,
    },
    createServices: () => createTestBackendServices(),
  });

  const dispatched = Promise.withResolvers<void>();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", config.discovery.publicOrigin);
    void runtime
      .dispatch({ request, response, url })
      .then(dispatched.resolve, dispatched.reject);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    runtime,
    server,
    dispatched: dispatched.promise,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

describe("self-hosted function runtime Effect boundary", () => {
  it("interrupts a nested direct read and blocks its late worker submission", async () => {
    const started = Promise.withResolvers<FunctionHandlerDeps>();
    const worker = vi.fn();
    const interrupted = Promise.withResolvers<void>();
    let parent: Request | undefined;
    vi.doMock("../../views/handlers/index.js", () => ({
      getViewOptions: { demoAccess: "read", skipAuthResolution: true },
      getView: (_input: unknown, deps: FunctionHandlerDeps) => {
        parent = deps.request;
        return deps.invokeRegisteredFunction!("execute-view-search", {});
      },
      executeViewSearchOptions: { anonymousAccessAllowed: true },
      executeViewSearch: (_input: unknown, deps: FunctionHandlerDeps) => {
        started.resolve(deps);
        return Effect.never.pipe(
          Effect.onInterrupt(() => Effect.sync(() => interrupted.resolve())),
        );
      },
    }));
    vi.doMock("../../search/handlers/index-content.js", () => ({
      indexContentOptions: {},
      indexContent: worker,
    }));
    const server = await startSelfHostedFunctionServer(
      new MemoryLoggerService(),
    );
    const request = http.request(
      server.baseUrl + "/api/v1/functions/get-view",
      {
        method: "POST",
      },
    );
    request.on("error", () => undefined);
    try {
      request.end("{}");
      const deps = await started.promise;
      expect(deps.request).toBe(parent);
      request.destroy();
      await server.dispatched;
      await interrupted.promise;
      await expect(
        deps.invokeRegisteredFunction!("index-content", {}),
      ).rejects.toMatchObject({
        httpStatus: 499,
      });
      expect(worker).not.toHaveBeenCalled();
    } finally {
      request.destroy();
      vi.doUnmock("../../views/handlers/index.js");
      vi.doUnmock("../../search/handlers/index-content.js");
      await server.close();
    }
  });

  it("releases the nested read of an agent action when the caller disconnects", async () => {
    const started = Promise.withResolvers<FunctionHandlerDeps>();
    const interrupted = Promise.withResolvers<void>();
    vi.stubEnv("AGENT_RUNTIME_INTERNAL_TOKEN", "test-agent-token");
    vi.doMock("../../views/handlers/index.js", () => ({
      getViewOptions: { demoAccess: "read" },
      getView: (_input: unknown, deps: FunctionHandlerDeps) => {
        started.resolve(deps);
        return Effect.never.pipe(
          Effect.onInterrupt(() => Effect.sync(() => interrupted.resolve())),
        );
      },
    }));
    const logger = new MemoryLoggerService();
    const server = await startSelfHostedFunctionServer(logger);
    const request = http.request(
      server.baseUrl + "/api/v1/functions/execute-action",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-agent-service-token": "test-agent-token",
          "x-memex-user-id": "user-1",
        },
      },
    );
    request.on("error", () => undefined);
    try {
      request.end(
        JSON.stringify({ actionId: "views.get", input: { viewId: "view-1" } }),
      );
      const deps = await started.promise;
      expect(deps.userId).toBe("user-1");
      request.destroy();
      await interrupted.promise;
      await server.dispatched;
      expect(deps.request.signal.aborted).toBe(true);
      expect(logger.entries.filter((entry) => entry.level === "error")).toEqual(
        [],
      );
    } finally {
      request.destroy();
      vi.doUnmock("../../views/handlers/index.js");
      await server.close();
    }
  });

  it("does not log a server failure when the client disconnects during upload", async () => {
    const logger = new MemoryLoggerService();
    const server = await startSelfHostedFunctionServer(logger);
    const upload = http.request(
      server.baseUrl + "/api/v1/functions/create-view",
      {
        method: "POST",
        headers: { "Content-Length": 100 },
      },
    );
    upload.on("error", () => undefined);
    try {
      server.server.once("request", (request) => {
        request.once("data", () => upload.destroy());
      });
      upload.write("{");
      await server.dispatched;
      expect(logger.entries.filter((entry) => entry.level === "error")).toEqual(
        [],
      );
    } finally {
      upload.destroy();
      await server.close();
    }
  });

  it("runs unary Effect success, preserves mapped HTTP errors, and interrupts reads on client disconnect without false 500s", async () => {
    const readStarted = Promise.withResolvers<void>();
    const readInterrupted = Promise.withResolvers<void>();
    let observedSignalAborted = false;

    vi.doMock("../../memex-services/handlers/prices.js", () => ({
      pricesOptions: { requiresAuth: false, demoAccess: "read" },
      prices: (_input: unknown, deps: FunctionHandlerDeps) => {
        const mode = new URL(deps.request.url).searchParams.get("mode");
        if (mode === "error") {
          return Effect.fail(
            Object.assign(new Error("Invalid price filter"), {
              httpStatus: 422,
              errorCode: "invalid_filter",
            }),
          );
        }
        if (mode === "slow") {
          return Effect.suspend(() => {
            readStarted.resolve();
            return Effect.never;
          }).pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                observedSignalAborted = deps.request.signal.aborted;
                readInterrupted.resolve();
              }),
            ),
          );
        }
        return Effect.succeed({ currency: "USD", tier: "standard" });
      },
    }));

    const logger = new MemoryLoggerService();
    const server = await startSelfHostedFunctionServer(logger);

    try {
      // 1. Unary Effect success with CORS header preserved
      const ok = await fetch(`${server.baseUrl}/api/v1/functions/prices`, {
        method: "GET",
        headers: { Origin: "https://memex.garden" },
      });
      expect(ok.status).toBe(200);
      expect(ok.headers.get("access-control-allow-origin")).toBe(
        "https://memex.garden",
      );
      expect(await ok.json()).toEqual({ currency: "USD", tier: "standard" });

      // 2. Mapped 422 error preserved without error logs
      const err = await fetch(
        `${server.baseUrl}/api/v1/functions/prices?mode=error`,
        { method: "GET" },
      );
      expect(err.status).toBe(422);
      expect(await err.json()).toEqual({
        error: "Invalid price filter",
        message: "Invalid price filter",
        errorCode: "invalid_filter",
      });

      // 3. Body size limit preserved (413)
      const oversize = await fetch(
        `${server.baseUrl}/api/v1/functions/prices`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data: "a".repeat(512) }),
        },
      );
      expect(oversize.status).toBe(413);

      // 4. Client disconnect interrupts the Effect read cleanly without error logs
      const req = http.request(
        `${server.baseUrl}/api/v1/functions/prices?mode=slow`,
        { method: "GET" },
      );
      req.on("error", () => undefined);
      req.end();
      await readStarted.promise;
      req.destroy();
      await readInterrupted.promise;

      expect(observedSignalAborted).toBe(true);
      expect(logger.entries.filter((entry) => entry.level === "error")).toEqual(
        [],
      );
    } finally {
      vi.doUnmock("../../memex-services/handlers/prices.js");
      await server.close();
    }
  });

  it("cleans up streaming handlers on client disconnect while letting waitUntil tasks finish", async () => {
    const streamCancelled = Promise.withResolvers<void>();
    let signalAbortedOnCancel = false;
    let waitUntilCompleted = false;

    vi.doMock("../../search/handlers/stream-search.js", () => ({
      streamSearchOptions: { demoAccess: "read", anonymousAccessAllowed: true },
      streamSearch: (_input: unknown, deps: FunctionHandlerDeps) =>
        Effect.succeed(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(
                  new TextEncoder().encode(
                    `${JSON.stringify({ type: "results", count: 1 })}\n`,
                  ),
                );
              },
              cancel() {
                signalAbortedOnCancel = deps.request.signal.aborted;
                const waitUntil = deps.services.edgeRuntime.getWaitUntil();
                waitUntil?.(
                  new Promise<void>((resolve) => setTimeout(resolve, 20)).then(
                    () => {
                      waitUntilCompleted = true;
                    },
                  ),
                );
                streamCancelled.resolve();
              },
            }),
            { headers: { "Content-Type": "application/x-ndjson" } },
          ),
        ),
    }));

    const logger = new MemoryLoggerService();
    const server = await startSelfHostedFunctionServer(logger);

    try {
      const firstChunk = Promise.withResolvers<string>();
      const req = http.request(
        `${server.baseUrl}/api/v1/functions/stream-search`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        },
        (res) => {
          res.once("data", (chunk: Buffer) => {
            firstChunk.resolve(chunk.toString("utf8"));
            req.destroy();
          });
        },
      );
      req.on("error", () => undefined);
      req.end(JSON.stringify({ query: "memex" }));

      expect(await firstChunk.promise).toContain('"type":"results"');
      await streamCancelled.promise;
      await server.runtime.waitForBackgroundTasks();

      expect(signalAbortedOnCancel).toBe(true);
      expect(waitUntilCompleted).toBe(true);
      expect(logger.entries.filter((entry) => entry.level === "error")).toEqual(
        [],
      );
    } finally {
      vi.doUnmock("../../search/handlers/stream-search.js");
      await server.close();
    }
  });

  it("lets accepted mutations, detached background workers, and waitUntil jobs survive client disconnect (Rule W)", async () => {
    const mutationStarted = Promise.withResolvers<void>();
    const releaseMutation = Promise.withResolvers<void>();
    let mutationInterrupted = false;
    let mutationCompleted = false;
    let workerRan = false;
    let workerSignalAborted: boolean | null = null;
    let waitUntilCompleted = false;

    vi.doMock("../../search/handlers/index-content.js", () => ({
      indexContentOptions: { requiresAuth: false },
      indexContent: (_input: unknown, deps: FunctionHandlerDeps) =>
        Effect.gen(function* () {
          workerSignalAborted = deps.request.signal.aborted;
          yield* Effect.promise(
            () => new Promise<void>((resolve) => setTimeout(resolve, 20)),
          );
          workerRan = true;
          return { success: true };
        }),
    }));

    vi.doMock("../../views/handlers/index.js", () => ({
      createViewOptions: {
        requiresAuth: false,
        skipAuthResolution: true,
      },
      createView: (_input: unknown, deps: FunctionHandlerDeps) =>
        Effect.gen(function* () {
          mutationStarted.resolve();
          yield* Effect.promise(() => releaseMutation.promise);
          mutationCompleted = true;

          const bgWork = deps.invokeRegisteredFunction!(
            "index-content",
            { entity_id: "entity-1" },
            { userId: "user-1" },
          );
          deps.backgroundTaskTracker?.track({
            functionName: "index-content",
            promise: bgWork,
            contextLabel: "rule-w-test",
          });
          deps.services.edgeRuntime.getWaitUntil()?.(
            new Promise<void>((resolve) => setTimeout(resolve, 20)).then(() => {
              waitUntilCompleted = true;
            }),
          );
          return { created: true };
        }).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              mutationInterrupted = true;
            }),
          ),
        ),
    }));

    const logger = new MemoryLoggerService();
    const server = await startSelfHostedFunctionServer(logger);

    try {
      const req = http.request(
        `${server.baseUrl}/api/v1/functions/create-view`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        },
      );
      req.on("error", () => undefined);
      req.end(JSON.stringify({ name: "Reading" }));

      await mutationStarted.promise;
      req.destroy();
      await new Promise((resolve) => setTimeout(resolve, 25));
      releaseMutation.resolve();
      await new Promise((resolve) => setTimeout(resolve, 40));
      await server.runtime.waitForBackgroundTasks();

      expect(mutationInterrupted).toBe(false);
      expect(mutationCompleted).toBe(true);
      expect(workerRan).toBe(true);
      expect(workerSignalAborted).toBe(false);
      expect(waitUntilCompleted).toBe(true);
      expect(logger.entries.filter((entry) => entry.level === "error")).toEqual(
        [],
      );
    } finally {
      vi.doUnmock("../../views/handlers/index.js");
      vi.doUnmock("../../search/handlers/index-content.js");
      await server.close();
    }
  });

  it("logs post-disconnect 500s and deduplicates waitUntil failure logs", async () => {
    const failStarted = Promise.withResolvers<void>();
    const releaseFail = Promise.withResolvers<void>();
    vi.doMock("../../views/handlers/index.js", () => ({
      createViewOptions: {
        requiresAuth: false,
        skipAuthResolution: true,
      },
      createView: (_input: unknown, deps: FunctionHandlerDeps) =>
        Effect.gen(function* () {
          const mode = new URL(deps.request.url).searchParams.get("mode");
          if (mode === "dedup-bg") {
            const failingPromise = Promise.reject(new Error("bg boom"));
            deps.backgroundTaskTracker?.track({
              functionName: "create-view",
              promise: failingPromise,
              contextLabel: "dedup-test",
            });
            deps.services.edgeRuntime.getWaitUntil()?.(failingPromise);
            return { ok: true };
          }

          if (mode === "fail-after-disconnect") {
            failStarted.resolve();
            yield* Effect.promise(() => releaseFail.promise);
            return yield* Effect.fail(new Error("db write failed"));
          }
        }),
    }));

    const logger = new MemoryLoggerService();
    const server = await startSelfHostedFunctionServer(logger);

    try {
      const failReq = http.request(
        `${server.baseUrl}/api/v1/functions/create-view?mode=fail-after-disconnect`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        },
      );
      failReq.on("error", () => undefined);
      failReq.end(JSON.stringify({ name: "Failing" }));
      await failStarted.promise;
      failReq.destroy();
      await new Promise((resolve) => setTimeout(resolve, 25));
      releaseFail.resolve();
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(
        logger.entries.filter(
          (entry) =>
            entry.level === "error" &&
            entry.message === "Self-hosted function failed",
        ),
      ).toHaveLength(1);

      const dedupRes = await fetch(
        `${server.baseUrl}/api/v1/functions/create-view?mode=dedup-bg`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        },
      );
      expect(dedupRes.status).toBe(200);
      await server.runtime.waitForBackgroundTasks();
      const bgErrors = logger.entries.filter(
        (entry) =>
          entry.level === "error" &&
          (entry.message === "Background function task failed" ||
            entry.message === "Background function failed"),
      );
      expect(bgErrors).toHaveLength(1);
      expect(bgErrors[0]?.message).toBe("Background function task failed");
    } finally {
      vi.doUnmock("../../views/handlers/index.js");
      await server.close();
    }
  });
});
