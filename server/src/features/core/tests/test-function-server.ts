import http from "node:http";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";
import type { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import {
  isRegisteredStreamFunctionName,
  isRegisteredUnaryFunctionName,
} from "~/features/cloud-functions/utils/registry";
import { loadSelfHostedServerConfig } from "../../self-hosting/runtime/config";
import { createTestBackendServices } from "./test-services";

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

export async function startSelfHostedFunctionServer(
  logger: MemoryLoggerService,
  config = createRuntimeConfig(),
) {
  vi.stubEnv("MEMEX_API_URL", "http://127.0.0.1:54321");
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "test-service-role-key");
  vi.stubEnv("MEMEX_STORAGE_KEY", "test-storage-key");
  vi.stubEnv("MEMEX_FUNCTIONS_TEST_MODE", "true");

  const { createSelfHostedFunctionRuntime } =
    await import("../../self-hosting/runtime/function-runtime");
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
