import http from "node:http";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import * as functionNames from "~/features/cloud-functions/utils/registry";
import type { BackendServicesModules } from "../types";
import { backgroundWorkerServiceAuth } from "../utils/background-worker-service-auth";
import { loadSelfHostedServerConfig } from "../../self-hosting/runtime/config";
import { createSelfHostedFunctionRuntime } from "../../self-hosting/runtime/function-runtime";
import type { TestStack } from "./index";
import { createTestBackendServices } from "./test-services";

/**
 * Serves the real functions from the test process on the data of the test
 * stack, so a test can replace a Service that calls an outside API.
 */
export async function startTestFunctionRuntime(
  stack: TestStack,
  services: Partial<BackendServicesModules>,
) {
  const encryptionKey = Buffer.from(
    crypto.getRandomValues(new Uint8Array(32)),
  ).toString("base64");
  const workerToken = crypto.randomUUID();
  const env = {
    [backgroundWorkerServiceAuth.envVar]: workerToken,
    MEMEX_API_URL: stack.apiUrl,
    MEMEX_DIRECT_DATABASE_URL: stack.databaseUrl,
    MEMEX_SERVICE_ROLE_KEY: stack.serviceRoleKey,
    MEMEX_AUTH_KEY: stack.serviceRoleKey,
    MEMEX_STORAGE_KEY: stack.serviceRoleKey,
    MEMEX_FUNCTIONS_TEST_MODE: "true",
    OPENROUTER_KEY_ENCRYPTION_KEY: encryptionKey,
    QDRANT_URL: stack.qdrantUrl,
    QDRANT_API_KEY: stack.qdrantApiKey,
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);

  const config = loadSelfHostedServerConfig({
    MEMEX_INSTANCE_ID: crypto.randomUUID(),
    MEMEX_PUBLIC_ORIGIN: stack.baseUrl,
    MEMEX_SERVER_VERSION: "0.0.0",
    MEMEX_MIN_EXTENSION_VERSION: "0.0.0",
    MEMEX_PUBLISHABLE_KEY: stack.publishableKey,
    MEMEX_API_URL: stack.apiUrl,
    MEMEX_SERVICE_ROLE_KEY: stack.serviceRoleKey,
    PROVIDER_RUNTIME_URL: stack.baseUrl,
    MEMEX_TRANSCRIPTION_RUNTIME_URL: stack.baseUrl,
  });
  const runtime = createSelfHostedFunctionRuntime({
    config,
    logger: new MemoryLoggerService(),
    functionNames,
    createServices: () => ({ ...createTestBackendServices(), ...services }),
  });
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", stack.baseUrl);
    runtime
      .dispatch({ request, response, url })
      .catch((error: Error) => response.destroy(error));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    functionsUrl: `http://127.0.0.1:${port}/api/v1/functions`,
    workerHeaders: { [backgroundWorkerServiceAuth.headerName]: workerToken },
    waitForBackgroundTasks: runtime.waitForBackgroundTasks,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      vi.unstubAllEnvs();
    },
  };
}
