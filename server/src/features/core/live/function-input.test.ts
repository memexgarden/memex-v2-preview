import http, { type RequestListener } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import {
  isRegisteredStreamFunctionName,
  isRegisteredUnaryFunctionName,
} from "~/features/cloud-functions/utils/registry";
import { loadSelfHostedServerConfig } from "~/features/self-hosting/runtime/config";
import { createSelfHostedFunctionRuntime } from "~/features/self-hosting/runtime/function-runtime";
import { createTestBackendServices } from "../tests/test-services";
import { toWebRequest, writeWebResponse } from "../utils/node-http";

const originalEdgeRuntime = Reflect.get(globalThis, "EdgeRuntime");
/** A write that needs no input, so an empty one starts it. */
const write = vi.hoisted(() =>
  vi.fn(async (_input: unknown) => ({ done: true })),
);

vi.mock("../../views/handlers/index.js", () => ({
  createView: write,
  createViewOptions: { skipAuthResolution: true },
}));

beforeEach(() => {
  vi.stubEnv("MEMEX_API_URL", "http://127.0.0.1:1");
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "test-service-role-key");
  vi.stubEnv("MEMEX_STORAGE_KEY", "test-storage-key");
});

afterEach(() => {
  write.mockClear();
  vi.unstubAllEnvs();
  Reflect.set(globalThis, "EdgeRuntime", originalEdgeRuntime);
});

async function listen(listener: RequestListener): Promise<string> {
  const server = http.createServer(listener).listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/functions/create-view`;
}

/** The hosted function: the deployed wrapper around the write. */
async function loadHostedFunction() {
  const file = path.resolve(process.cwd(), "functions/_shared/wrapper.ts");
  const { createFunctionHandler } = (await import(
    pathToFileURL(file).href
  )) as {
    createFunctionHandler: (
      options: Record<string, unknown>,
      handler: typeof write,
      overrides: { createServices: () => Promise<unknown> },
    ) => (request: Request) => Promise<Response>;
  };
  return createFunctionHandler({ skipAuthResolution: true }, write, {
    createServices: async () => createTestBackendServices(),
  });
}

async function startHosted(): Promise<string> {
  const handle = await loadHostedFunction();
  return listen(async (request, response) => {
    const webRequest = await toWebRequest({
      request,
      url: new URL(request.url ?? "/", "http://127.0.0.1"),
      maxBodyBytes: 256,
    });
    await writeWebResponse({
      requestMethod: webRequest.method,
      source: await handle(webRequest),
      target: response,
    });
  });
}

/** The same function on a self-hosted instance. */
async function startSelfHosted(): Promise<string> {
  vi.stubEnv("MEMEX_FUNCTIONS_TEST_MODE", "true");
  const config = loadSelfHostedServerConfig({
    MEMEX_INSTANCE_ID: "11111111-1111-4111-8111-111111111111",
    MEMEX_PUBLIC_ORIGIN: "http://127.0.0.1:3210",
    MEMEX_SERVER_VERSION: "1.0.0",
    MEMEX_MIN_EXTENSION_VERSION: "1.0.0",
    MEMEX_PUBLISHABLE_KEY: "mx_publishable_test_key",
    MEMEX_API_URL: "http://127.0.0.1:1",
    MEMEX_SERVICE_ROLE_KEY: "test-service-role-key",
    PROVIDER_RUNTIME_URL: "http://127.0.0.1:1",
    MEMEX_TRANSCRIPTION_RUNTIME_URL: "http://127.0.0.1:1",
  });
  const runtime = createSelfHostedFunctionRuntime({
    config,
    logger: new MemoryLoggerService(),
    functionNames: {
      isRegisteredUnaryFunctionName,
      isRegisteredStreamFunctionName,
    },
    createServices: () => createTestBackendServices(),
  });
  return listen((request, response) => {
    const url = new URL(request.url ?? "/", config.discovery.publicOrigin);
    void runtime.dispatch({ request, response, url });
  });
}

const post = (url: string, body?: string) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

it.each([
  { place: "hosted", start: startHosted },
  { place: "self-hosted", start: startSelfHosted },
])("starts no $place write for a body that is not JSON", async ({ start }) => {
  const url = await start();
  const refused = await post(url, '{"onlyIfMissing": tr');

  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({
    message: "The request body is not valid JSON",
  });
  expect(write).not.toHaveBeenCalled();

  expect((await post(url)).status).toBe(200);
  expect((await post(url, '{"name":"Reading"}')).status).toBe(200);
  expect(write.mock.calls.map(([input]) => input)).toEqual([
    {},
    { name: "Reading" },
  ]);
});

it("starts no write when its upload breaks", async () => {
  const uploadError = new Error("The upload broke");
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => logged.mockRestore());
  const handle = await loadHostedFunction();
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    body: new ReadableStream({
      pull: (controller) => controller.error(uploadError),
    }),
    duplex: "half",
  };
  const answer = await handle(
    new Request("http://127.0.0.1/api/v1/functions/create-view", init),
  );

  expect(answer.status).toBe(500);
  expect(logged).toHaveBeenCalledExactlyOnceWith(
    "Function error:",
    uploadError.message,
    uploadError,
  );
  expect(write).not.toHaveBeenCalled();
});
