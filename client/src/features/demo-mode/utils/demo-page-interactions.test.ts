import { expect, it, onTestFinished, vi } from "vitest";
import {
  createRpcClient,
  createRpcServer,
  isAbortError,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { DemoShadowBackgroundLogic } from "../logic/demo-shadow-background-logic";
import { InMemoryDemoStorage } from "../storage/in-memory-demo-storage";
import { createDemoPageInteractionsModule } from "./demo-page-interactions";

/** The demo module on the real background module behind the extension RPC. */
async function setup() {
  const app = await setupSharedReadApp();
  const subscribe = vi.fn();
  app.services.contentProcessingRealtime.subscribe = subscribe;
  installFakeChromeRuntime();
  const server = new WebExtensionRpcTransport({ defaultTimeoutMs: 0 });
  const client = new WebExtensionRpcTransport({ defaultTimeoutMs: 0 });
  const unregister = createRpcServer(server, {
    pageInteractions: app.modules.pageInteractions,
  });
  const store = new DemoShadowBackgroundLogic({
    demoMode: { sessionId: "demo-session" } as never,
    storage: new InMemoryDemoStorage(),
    syncService: {
      listen: () => () => {},
      notifyUpdate: () => {},
      dispose: () => {},
    },
  });
  await store.initialize();
  onTestFinished(async () => {
    await store.cleanup();
    unregister();
    client.destroy();
    server.destroy();
  });
  const demo = createDemoPageInteractionsModule({
    modules: createRpcClient<BackgroundModuleRemoteInterfaces>(client),
    store,
    page: { url: "https://app.example.com/", title: "Demo" },
    preview: false,
  });
  return { app, demo, subscribe };
}

it("ends the wait for a job status when its reader closes", async () => {
  const { app, demo } = await setup();
  const read = app.holdNext("get_content_processing_wait_status");
  const reader = new AbortController();

  const status = demo.getContentProcessingJobStatus(
    { jobId: crypto.randomUUID() },
    { signal: reader.signal },
  );
  await read.reached;
  reader.abort();
  const result = await status.catch((error: unknown) => error);

  expect(isAbortError(result)).toBe(true);
}, 30_000);

it("opens no job subscription for a reader that closed", async () => {
  const { demo, subscribe } = await setup();

  const subscription = demo.subscribeToContentProcessingRealtime(
    { subscriptionId: crypto.randomUUID(), jobId: crypto.randomUUID() },
    { signal: AbortSignal.abort() },
  );

  const result = await subscription.catch((error: unknown) => error);
  expect(isAbortError(result)).toBe(true);
  expect(subscribe).not.toHaveBeenCalled();
}, 30_000);
