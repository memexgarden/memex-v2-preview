// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { AiExecutionEvent } from "@app/common/features/ai-runtime/services/types";
import type {
  CommonDatabase,
  CommonDatabaseClient,
} from "@app/common/features/core/database/database-client-types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import {
  createRpcClient,
  createRpcServer,
  isAbortError,
  isAbortSignal,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import { AiExecutionsBackgroundLogic } from "./ai-executions-background-logic";
import type { AiExecutionsBackgroundRemoteInterface } from "./types";

const LOCAL_TEST_API_URL = "http://127.0.0.1:54321";

// Real captured executionId from server/services/railway/provider-runtime/src/features/provider-execution/utils/__fixtures__/citation-repair-capture.json.
const CAPTURED_EXECUTION_ID = "3bc0bac7-ff27-421b-8e87-7e9e81bcaa25";

let dbClientSeq = 0;

async function expectAbort(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("Expected promise to reject with AbortError");
    },
    (reason: unknown) => reason,
  );
  expect(isAbortError(error)).toBe(true);
}

function setupHarness() {
  const transport = new DirectRpcTransport();
  const unexpectedFetch: typeof fetch = () =>
    Promise.reject(new Error("Unexpected network request"));
  const db: CommonDatabaseClient = createClient<CommonDatabase>(
    LOCAL_TEST_API_URL,
    "local-anon-key",
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: `ai-executions-stream-${++dbClientSeq}`,
      },
      global: { fetch: unexpectedFetch },
    },
  );
  const webExtAPIs = setupMockChrome({
    tabId: 1,
    baseUrl: LOCAL_TEST_API_URL,
  });
  const rpc = {
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(transport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(transport),
  };
  const services = setupBackgroundTestServices({
    webExtAPIs,
    db,
    getPublishableKey: () => "local-anon-key",
    getApiUrl: () => LOCAL_TEST_API_URL,
    getFunctionsUrl: () => LOCAL_TEST_API_URL,
    ...rpc,
  });
  const aiRuntime = services.aiRuntime;
  if (!aiRuntime) {
    throw new Error("Expected aiRuntime test service");
  }
  const aiExecutions = new AiExecutionsBackgroundLogic({
    webExtAPIs,
    services,
    storage: setupStorage({ database: createDatabaseService(db) }),
    ...rpc,
  });
  const unregisterServer = createRpcServer(transport, { aiExecutions });
  const rpcClient = createRpcClient<{
    aiExecutions: AiExecutionsBackgroundRemoteInterface;
  }>(transport);

  onTestFinished(async () => {
    unregisterServer();
    transport.destroy();
    await aiExecutions.cleanup();
  });

  return { aiRuntime, rpcClient };
}

describe("AiExecutionsBackgroundLogic.streamExecution RPC context", () => {
  it("passes a live signal to the pending runtime stream and aborts it on consumer detach without cancelling or resubmitting", async () => {
    const { aiRuntime, rpcClient } = setupHarness();

    let capturedSignal: AbortSignal | undefined;
    const pendingStream =
      Promise.withResolvers<AsyncIterable<AiExecutionEvent>>();
    const streamExecutionSpy = vi
      .spyOn(aiRuntime, "streamExecution")
      .mockImplementation((_executionId, options) => {
        capturedSignal = options?.signal;
        const onAbort = () =>
          pendingStream.reject(
            new DOMException("The operation was aborted.", "AbortError"),
          );
        if (capturedSignal?.aborted) {
          onAbort();
        } else {
          capturedSignal?.addEventListener("abort", onAbort, {
            once: true,
          });
        }
        return pendingStream.promise;
      });
    const cancelExecutionSpy = vi
      .spyOn(aiRuntime, "cancelExecution")
      .mockResolvedValue(undefined);
    const startExecutionSpy = vi
      .spyOn(aiRuntime, "startExecution")
      .mockRejectedValue(new Error("Unexpected execution resubmission"));

    const consumer = new AbortController();
    const stream = rpcClient.aiExecutions.streamExecution(
      CAPTURED_EXECUTION_ID,
      {},
      { timeoutMs: 0, signal: consumer.signal },
    );
    const pendingNext = stream.next();

    expect(streamExecutionSpy).toHaveBeenCalledTimes(1);
    expect(isAbortSignal(capturedSignal)).toBe(true);
    expect(capturedSignal?.aborted).toBe(false);
    expect(streamExecutionSpy).toHaveBeenCalledWith(CAPTURED_EXECUTION_ID, {
      signal: capturedSignal,
    });

    consumer.abort();

    expect(capturedSignal?.aborted).toBe(true);
    await expectAbort(pendingNext);
    expect(streamExecutionSpy).toHaveBeenCalledTimes(1);
    expect(cancelExecutionSpy).not.toHaveBeenCalled();
    expect(startExecutionSpy).not.toHaveBeenCalled();
  });
});
