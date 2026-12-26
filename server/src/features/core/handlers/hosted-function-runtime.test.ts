import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestBackendServices } from "../tests/test-services";

const tempDirs: string[] = [];
const originalEdgeRuntime = Reflect.get(globalThis, "EdgeRuntime");

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (originalEdgeRuntime === undefined) {
    Reflect.deleteProperty(globalThis, "EdgeRuntime");
  } else {
    Reflect.set(globalThis, "EdgeRuntime", originalEdgeRuntime);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

async function startHostedRuntimeServer(
  modules: Record<string, string>,
  envOverrides: Record<string, string> = {},
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "memex-hosted-fn-test-"));
  tempDirs.push(dir);
  for (const [slug, code] of Object.entries(modules)) {
    const fnDir = path.join(dir, "functions", slug);
    await mkdir(fnDir, { recursive: true });
    await writeFile(path.join(fnDir, "index.mjs"), code, "utf8");
  }

  const serverModuleUrl = pathToFileURL(
    path.resolve(process.cwd(), "services/railway/functions/server.mjs"),
  ).href;
  const serverModule = (await import(serverModuleUrl)) as {
    createFunctionsRuntime: (params: {
      env: Record<string, string | undefined>;
      baseUrl: string;
    }) => {
      createTierHandler: (manifest: {
        tier: string;
        snapshot: string;
        functions: Array<{ slug: string }>;
      }) => http.RequestListener;
      waitForBackgroundTasks: () => Promise<void>;
    };
    createFunctionsTierServer: (
      manifest: { tier: string },
      handler: http.RequestListener,
    ) => http.Server;
  };

  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const publicKeyDerBase64 = publicKey
    .export({ type: "spki", format: "der" })
    .toString("base64");

  const runtime = serverModule.createFunctionsRuntime({
    env: {
      MEMEX_PUBLIC_ORIGIN: "http://127.0.0.1",
      MEMEX_MAX_REQUEST_BODY_BYTES: "256",
      MEMEX_PUBLISHABLE_KEY: "mx_publishable_test_key",
      MEMEX_FUNCTION_CALLER_HASHES: "[]",
      MEMEX_AUTH_PUBLIC_KEY: publicKeyDerBase64,
      ...envOverrides,
    },
    baseUrl: pathToFileURL(path.join(dir, "server.mjs")).href,
  });
  const manifest = {
    tier: "always-on",
    snapshot: "test-snapshot",
    functions: Object.keys(modules).map((slug) => ({ slug })),
  };
  const server = serverModule.createFunctionsTierServer(
    manifest,
    runtime.createTierHandler(manifest),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    runtime,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

describe("hosted Railway functions runtime (server.mjs) + wrapper Effect boundary", () => {
  it("routes wrapper handlers through runFunctionHandler for unary success, mapped errors, 499 disconnects, and Rule W mutations", async () => {
    vi.stubEnv("MEMEX_API_URL", "http://127.0.0.1:54321");
    vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "test-service-role-key");
    vi.stubEnv("MEMEX_STORAGE_KEY", "test-storage-key");

    const wrapperUrl = pathToFileURL(
      path.resolve(process.cwd(), "functions/_shared/wrapper.ts"),
    ).href;
    const { Effect } = await import("effect");
    const { createFunctionHandler } = (await import(wrapperUrl)) as {
      createFunctionHandler: (
        options: Record<string, unknown>,
        fn: (input: unknown, deps: { request: Request }) => unknown,
        overrides?: { createServices?: () => Promise<unknown> },
      ) => (request: Request) => Promise<Response>;
    };
    const services = createTestBackendServices();
    const createServices = async () => services;
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const okHandler = createFunctionHandler(
      { demoAccess: "read", skipAuthResolution: true },
      (input) => Effect.succeed({ ok: true, input }),
      { createServices },
    );
    const okRes = await okHandler(
      new Request("http://127.0.0.1/ok", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://memex.garden",
        },
        body: JSON.stringify({ q: "effect" }),
      }),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("access-control-allow-origin")).toBe(
      "https://memex.garden",
    );
    expect(await okRes.json()).toEqual({ ok: true, input: { q: "effect" } });

    const errorHandler = createFunctionHandler(
      { demoAccess: "read", skipAuthResolution: true },
      () =>
        Effect.fail(
          Object.assign(new Error("Invalid filter"), {
            httpStatus: 422,
            errorCode: "invalid_filter",
            provider: "memex",
          }),
        ),
      { createServices },
    );
    const errRes = await errorHandler(
      new Request("http://127.0.0.1/err", { method: "POST" }),
    );
    expect(errRes.status).toBe(422);
    expect(await errRes.json()).toEqual({
      error: "Invalid filter",
      message: "Invalid filter",
      errorCode: "invalid_filter",
      provider: "memex",
    });

    for (const [httpStatus, text] of [
      [503, "Service Unavailable"],
      [500, "Internal server error"],
    ] as const) {
      const failingHandler = createFunctionHandler(
        { demoAccess: "read", skipAuthResolution: true },
        () =>
          Effect.fail(
            Object.assign(new Error("connect ECONNREFUSED 10.0.0.7:5432"), {
              httpStatus,
            }),
          ),
        { createServices },
      );
      const failedRes = await failingHandler(
        new Request("http://127.0.0.1/fail", { method: "POST" }),
      );
      expect(failedRes.status).toBe(httpStatus);
      expect(await failedRes.json()).toEqual({ error: text, message: text });
    }
    expect(consoleError).toHaveBeenCalledTimes(2);
    consoleError.mockClear();

    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    const interrupted = Promise.withResolvers<void>();
    const readHandler = createFunctionHandler(
      { demoAccess: "read", skipAuthResolution: true },
      () =>
        Effect.suspend(() => {
          started.resolve();
          return Effect.never;
        }).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              interrupted.resolve();
            }),
          ),
        ),
      { createServices },
    );
    const pendingRead = readHandler(
      new Request("http://127.0.0.1/read", {
        method: "POST",
        signal: controller.signal,
      }),
    );
    await started.promise;
    controller.abort();
    const cancelledRes = await pendingRead;
    expect(cancelledRes.status).toBe(499);
    await interrupted.promise;
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("names the function in the report of a failed request", async () => {
    const errorResponseUrl = pathToFileURL(
      path.resolve(process.cwd(), "functions/_shared/error-response.ts"),
    ).href;
    // Each function waits, so that both requests run at the same time.
    const code = `
      import { createErrorResponse } from ${JSON.stringify(errorResponseUrl)};
      export default async function (request) {
        const { message } = await request.json();
        await new Promise((resolve) => setTimeout(resolve, 20));
        return createErrorResponse(new Error(message), {});
      }
    `;
    const hosted = await startHostedRuntimeServer({
      prices: code,
      "emoji-data": code,
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const slugs = ["prices", "emoji-data"];
      await Promise.all(
        slugs.map((slug) =>
          fetch(`${hosted.baseUrl}/api/v1/functions/${slug}`, {
            method: "POST",
            body: JSON.stringify({ message: `from ${slug}` }),
          }),
        ),
      );
      for (const slug of slugs) {
        expect(logged).toHaveBeenCalledWith(
          `Function ${slug} error:`,
          `from ${slug}`,
          expect.any(Error),
        );
      }
    } finally {
      await hosted.close();
    }
  });

  it("handles JWT protection, body limits, read disconnects, streaming cleanup, and Rule W mutation + waitUntil survival", async () => {
    const handlerEffectUrl = pathToFileURL(
      path.resolve(
        process.cwd(),
        "src/features/core/handlers/handler-effect.ts",
      ),
    ).href;
    const effectUrl = pathToFileURL(
      path.resolve(process.cwd(), "../node_modules/effect/dist/index.js"),
    ).href;

    const eventsKey = "__memexHostedBoundaryTestEvents__";
    const state = {
      readStarted: Promise.withResolvers<void>(),
      readInterrupted: Promise.withResolvers<void>(),
      streamCancelled: Promise.withResolvers<void>(),
      mutationStarted: Promise.withResolvers<void>(),
      releaseMutation: Promise.withResolvers<void>(),
      mutationCompleted: false,
      mutationInterrupted: false,
      waitUntilCompleted: false,
    };
    Reflect.set(globalThis, eventsKey, state);

    const hosted = await startHostedRuntimeServer({
      "protected-unary": `
        import { Effect } from ${JSON.stringify(effectUrl)};
        import { runFunctionHandler } from ${JSON.stringify(handlerEffectUrl)};
        export async function handleProtectedRequest(request, verifyRequest) {
          const rejection = await verifyRequest(request);
          if (rejection) return rejection;
          const input = await request.json().catch(() => ({}));
          const result = await runFunctionHandler({
            handler: (payload) => Effect.succeed({ ok: true, echo: payload.name }),
            input,
            deps: { request },
            options: { demoAccess: "read" },
          });
          return Response.json(result, {
            status: 200,
            headers: { "Access-Control-Allow-Origin": "https://memex.garden" },
          });
        }
      `,
      "read-slow": `
        import { Effect } from ${JSON.stringify(effectUrl)};
        import { runFunctionHandler } from ${JSON.stringify(handlerEffectUrl)};
        export default async function (request) {
          const state = globalThis[${JSON.stringify(eventsKey)}];
          const result = await runFunctionHandler({
            handler: () =>
              Effect.suspend(() => {
                state.readStarted.resolve();
                return Effect.never;
              }).pipe(
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    state.readInterrupted.resolve();
                  }),
                ),
              ),
            input: {},
            deps: { request },
            options: { demoAccess: "read" },
          });
          return Response.json(result);
        }
      `,
      "stream-slow": `
        import { Effect } from ${JSON.stringify(effectUrl)};
        import { runFunctionHandler } from ${JSON.stringify(handlerEffectUrl)};
        export default async function (request) {
          const state = globalThis[${JSON.stringify(eventsKey)}];
          return runFunctionHandler({
            handler: () =>
              Effect.succeed(
                new Response(
                  new ReadableStream({
                    start(controller) {
                      controller.enqueue(
                        new TextEncoder().encode(JSON.stringify({ type: "results" }) + "\\n"),
                      );
                    },
                    cancel() {
                      state.streamCancelled.resolve();
                    },
                  }),
                  { headers: { "Content-Type": "application/x-ndjson" } },
                ),
              ),
            input: {},
            deps: { request },
            options: { demoAccess: "read" },
          });
        }
      `,
      "mutation-save": `
        import { Effect } from ${JSON.stringify(effectUrl)};
        import { runFunctionHandler } from ${JSON.stringify(handlerEffectUrl)};
        export default async function (request) {
          const state = globalThis[${JSON.stringify(eventsKey)}];
          const result = await runFunctionHandler({
            handler: () =>
              Effect.gen(function* () {
                state.mutationStarted.resolve();
                yield* Effect.promise(() => state.releaseMutation.promise);
                state.mutationCompleted = true;
                globalThis.EdgeRuntime.waitUntil(
                  new Promise((resolve) => setTimeout(resolve, 20)).then(() => {
                    state.waitUntilCompleted = true;
                  }),
                );
                return { saved: true };
              }).pipe(
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    state.mutationInterrupted = true;
                  }),
                ),
              ),
            input: {},
            deps: { request },
          });
          return Response.json(result);
        }
      `,
    });

    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    try {
      // 1. Protected JWT verification refuses missing auth and allows valid project key
      const unauth = await fetch(
        `${hosted.baseUrl}/api/v1/functions/protected-unary`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "memex" }),
        },
      );
      expect(unauth.status).toBe(401);

      const okResponse = await fetch(
        `${hosted.baseUrl}/api/v1/functions/protected-unary`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-memex-key": "mx_publishable_test_key",
          },
          body: JSON.stringify({ name: "memex" }),
        },
      );
      expect(okResponse.status).toBe(200);
      expect(okResponse.headers.get("access-control-allow-origin")).toBe(
        "https://memex.garden",
      );
      expect(await okResponse.json()).toEqual({ ok: true, echo: "memex" });

      // 2. Body size limit preserved (413)
      const oversizeResponse = await fetch(
        `${hosted.baseUrl}/api/v1/functions/protected-unary`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-memex-key": "mx_publishable_test_key",
          },
          body: JSON.stringify({ name: "x".repeat(512) }),
        },
      );
      expect(oversizeResponse.status).toBe(413);

      // 3. Unary read disconnect interrupts Effect without console.error
      const readReq = http.request(
        `${hosted.baseUrl}/api/v1/functions/read-slow`,
        { method: "POST" },
      );
      readReq.on("error", () => undefined);
      readReq.end();
      await state.readStarted.promise;
      readReq.destroy();
      await state.readInterrupted.promise;

      // 4. Streaming disconnect cancels ReadableStream cleanly without console.error
      const firstChunk = Promise.withResolvers<string>();
      const streamReq = http.request(
        `${hosted.baseUrl}/api/v1/functions/stream-slow`,
        { method: "POST" },
        (res) => {
          res.once("data", (chunk: Buffer) => {
            firstChunk.resolve(chunk.toString("utf8"));
            streamReq.destroy();
          });
        },
      );
      streamReq.on("error", () => undefined);
      streamReq.end();
      expect(await firstChunk.promise).toContain('"type":"results"');
      await state.streamCancelled.promise;

      // 5. Accepted mutation + waitUntil survive client disconnect (Rule W)
      const mutationReq = http.request(
        `${hosted.baseUrl}/api/v1/functions/mutation-save`,
        { method: "POST" },
      );
      mutationReq.on("error", () => undefined);
      mutationReq.end();
      await state.mutationStarted.promise;
      mutationReq.destroy();
      await new Promise((resolve) => setTimeout(resolve, 25));
      state.releaseMutation.resolve();
      await new Promise((resolve) => setTimeout(resolve, 40));
      await hosted.runtime.waitForBackgroundTasks();

      expect(state.mutationInterrupted).toBe(false);
      expect(state.mutationCompleted).toBe(true);
      expect(state.waitUntilCompleted).toBe(true);
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(globalThis, eventsKey);
      await hosted.close();
    }
  });
});
