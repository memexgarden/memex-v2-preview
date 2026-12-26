import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { FunctionHandlerDeps } from "../handlers/types";
import { createTestBackendServices } from "../tests/test-services";
import { createRoutedDatabaseClient } from "../../self-hosting/runtime/database-client";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function setup() {
  vi.stubEnv("MEMEX_API_URL", "http://127.0.0.1:54321");
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "test-service-role-key");
  vi.stubEnv("MEMEX_STORAGE_KEY", "test-storage-key");
  const wrapper = pathToFileURL(
    path.resolve(process.cwd(), "functions/_shared/wrapper.ts"),
  ).href;
  const { createFunctionHandler } = (await import(wrapper)) as {
    createFunctionHandler: (
      options: Record<string, unknown>,
      handler: (input: unknown, deps: FunctionHandlerDeps) => Promise<unknown>,
      overrides: { createServices: () => Promise<unknown> },
    ) => (request: Request) => Promise<Response>;
  };
  const started = Promise.withResolvers<Request>();
  const release = Promise.withResolvers<Response>();
  const db = createRoutedDatabaseClient({
    logger: new MemoryLoggerService(),
    fetch: async (input, init) => {
      started.resolve(new Request(input, init));
      return release.promise;
    },
  });
  const services = createTestBackendServices({ db });
  const controller = new AbortController();
  const request = new Request("http://127.0.0.1/parent", {
    method: "POST",
    headers: { "x-user-id": crypto.randomUUID() },
    signal: controller.signal,
  });
  return {
    controller,
    request,
    started,
    release,
    services,
    run(
      read: boolean,
      handler: (deps: FunctionHandlerDeps) => Promise<unknown>,
    ) {
      return createFunctionHandler(
        { skipAuthResolution: true, demoAccess: read ? "read" : undefined },
        (_, deps) => handler(deps),
        { createServices: async () => services },
      )(request);
    },
  };
}

it.each([
  { read: true, name: "get-view", cancelled: true },
  { read: true, name: "execute-view-search", cancelled: true },
  { read: true, name: "create-view", cancelled: false },
  { read: false, name: "get-view", cancelled: false },
])(
  "propagates disconnect to $name only under a read owner ($read)",
  async ({ read, name, cancelled }) => {
    const { controller, request, started, release, run } = await setup();
    const pending = run(read, (deps) =>
      deps.invokeRegisteredFunction!(name, {}),
    );
    const nested = await started.promise;
    controller.abort();
    release.resolve(Response.json({}));
    expect((await pending).status).toBe(read ? 499 : 200);
    expect(nested.headers.get("x-user-id")).toBe(
      request.headers.get("x-user-id"),
    );
    expect(nested.signal.aborted).toBe(cancelled);
  },
);

it.each([
  { name: "get-view", cancelled: true },
  { name: "create-view", cancelled: false },
])(
  "gives $name its own read owner under an accepted request ($cancelled)",
  async ({ name, cancelled }) => {
    const { started, release, run } = await setup();
    const owner = new AbortController();
    const pending = run(false, (deps) =>
      deps.invokeRegisteredFunction!(name, {}, { signal: owner.signal }),
    );
    const nested = await started.promise;
    owner.abort();
    release.resolve(Response.json({}));
    expect((await pending).status).toBe(cancelled ? 499 : 200);
    expect(nested.signal.aborted).toBe(cancelled);
  },
);

it("does not dispatch new work from a disconnected read", async () => {
  const { controller, services, run } = await setup();
  const invoke = vi.spyOn(services.cloudFunctions, "invoke");
  const finished = Promise.withResolvers<void>();
  const response = await run(true, async (deps) => {
    controller.abort();
    try {
      return await deps.invokeRegisteredFunction!("create-view", {});
    } finally {
      finished.resolve();
    }
  });
  await finished.promise;
  expect(response.status).toBe(499);
  expect(invoke).not.toHaveBeenCalled();
});
