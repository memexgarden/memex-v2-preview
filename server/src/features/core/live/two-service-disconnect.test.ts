import { once } from "node:events";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { createRoutedDatabaseClient } from "../../self-hosting/runtime/database-client";
import type { FunctionHandlerDeps } from "../handlers/types";
import { createTestBackendServices } from "../tests/test-services";

const originalEdgeRuntime = Reflect.get(globalThis, "EdgeRuntime");

afterEach(() => {
  vi.unstubAllEnvs();
  Reflect.set(globalThis, "EdgeRuntime", originalEdgeRuntime);
});

type Handler = (input: unknown, deps: FunctionHandlerDeps) => Promise<unknown>;
type Manifest = { tier: string; functions: { slug: string }[] };

const importServerFile = (file: string): Promise<unknown> =>
  import(pathToFileURL(path.resolve(process.cwd(), file)).href);

/** One deployed functions service: the hosted server with one wrapped handler. */
async function startService({
  slug,
  read,
  handler,
}: {
  slug: string;
  read: boolean;
  handler: Handler;
}) {
  const { createFunctionHandler } = (await importServerFile(
    "functions/_shared/wrapper.ts",
  )) as {
    createFunctionHandler: (
      options: Record<string, unknown>,
      handler: Handler,
      overrides: { createServices: () => Promise<unknown> },
    ) => (request: Request) => Promise<Response>;
  };
  const { createFunctionsRuntime, createFunctionsTierServer } =
    (await importServerFile("services/railway/functions/server.mjs")) as {
      createFunctionsRuntime: (params: { env: Record<string, string> }) => {
        createTierHandler: (manifest: Manifest) => http.RequestListener;
        handlers: Map<string, Promise<{ default: unknown }>>;
      };
      createFunctionsTierServer: (
        manifest: Manifest,
        handler: http.RequestListener,
      ) => http.Server;
    };
  const services = createTestBackendServices({
    db: createRoutedDatabaseClient({ logger: new MemoryLoggerService() }),
  });
  const runtime = createFunctionsRuntime({
    env: { MEMEX_PUBLIC_ORIGIN: "http://127.0.0.1" },
  });
  runtime.handlers.set(
    slug,
    Promise.resolve({
      default: createFunctionHandler(
        { skipAuthResolution: true, demoAccess: read ? "read" : undefined },
        handler,
        { createServices: async () => services },
      ),
    }),
  );
  const manifest = { tier: "always-on", functions: [{ slug }] };
  const server = createFunctionsTierServer(
    manifest,
    runtime.createTierHandler(manifest),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
}

it.each([
  { owner: "read", read: true, name: "get-view", released: true },
  { owner: "read", read: true, name: "create-view", released: false },
  { owner: "write", read: false, name: "get-view", released: false },
  { owner: "write", read: false, name: "create-view", released: false },
])(
  "$name in the second service under a $owner request is released with the caller: $released",
  async ({ read, name, released }) => {
    vi.stubEnv("MEMEX_API_URL", "http://127.0.0.1:1");
    vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "test-service-role-key");
    vi.stubEnv("MEMEX_STORAGE_KEY", "test-storage-key");
    const userId = crypto.randomUUID();
    const started = Promise.withResolvers<string | null>();
    const finish = Promise.withResolvers<void>();
    onTestFinished(() => finish.resolve());

    const second = await startService({
      slug: name,
      read: name === "get-view",
      handler: async (_, { request }) => {
        started.resolve(request!.headers.get("x-user-id"));
        await finish.promise;
        return { done: true };
      },
    });
    const secondClosed = Promise.withResolvers<boolean>();
    second.server.prependListener(
      "request",
      (_request: http.IncomingMessage, response: http.ServerResponse) => {
        response.once("close", () =>
          secondClosed.resolve(response.writableFinished),
        );
      },
    );

    vi.stubEnv("MEMEX_API_URL", second.url);
    const nestedAnswer = Promise.withResolvers<unknown>();
    const first = await startService({
      slug: "mcp-server",
      read,
      handler: async (_, deps) => {
        const answer = deps.invokeRegisteredFunction!(name, {});
        nestedAnswer.resolve(answer);
        return answer;
      },
    });
    const firstClosed = Promise.withResolvers<void>();
    first.server.prependListener(
      "request",
      (_request: http.IncomingMessage, response: http.ServerResponse) => {
        response.once("close", () => firstClosed.resolve());
      },
    );
    const settledAnswer = nestedAnswer.promise.then(
      (value) => ({ value }),
      (error: Error) => ({ error: error.name }),
    );

    const caller = new AbortController();
    const pending = fetch(`${first.url}/api/v1/functions/mcp-server`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-user-id": userId },
      body: "{}",
      signal: caller.signal,
    });
    const forwardedUserId = await Promise.race([
      started.promise,
      pending.then(async (response) => {
        throw new Error(
          `The first service answered early: ${response.status} ${await response.text()}`,
        );
      }),
    ]);
    expect(forwardedUserId).toBe(userId);
    caller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await firstClosed.promise;

    if (released) {
      // The second service sees the disconnect while its work is still open.
      expect(await secondClosed.promise).toBe(false);
      expect(await settledAnswer).toEqual({ error: "RequestCancelledError" });
    } else {
      finish.resolve();
      expect(await settledAnswer).toEqual({ value: { done: true } });
      expect(await secondClosed.promise).toBe(true);
    }
  },
);
