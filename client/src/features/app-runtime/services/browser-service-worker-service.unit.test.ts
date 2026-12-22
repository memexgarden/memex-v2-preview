import { afterEach, expect, it, vi } from "vitest";
import { startViewerProxyServiceWorkerCleanup } from "@/features/core/live/start-viewer-proxy-service-worker-cleanup";

const PROXY_WORKER_URL =
  "https://memex.garden/api/proxy?url=https%3A%2F%2Fexample.com%2Fsw.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

function registration(worker: { active?: string; waiting?: string }) {
  const toWorker = (scriptURL?: string) => (scriptURL ? { scriptURL } : null);
  return {
    installing: null,
    waiting: toWorker(worker.waiting),
    active: toWorker(worker.active),
    unregister: vi.fn(async () => true),
  };
}

it("removes only the service workers that proxied pages registered", async () => {
  const appWorker = registration({ active: "https://memex.garden/sw.js" });
  const activeProxyWorker = registration({ active: PROXY_WORKER_URL });
  const waitingProxyWorker = registration({ waiting: PROXY_WORKER_URL });
  const registrations = [appWorker, activeProxyWorker, waitingProxyWorker];
  vi.stubGlobal("navigator", {
    serviceWorker: { getRegistrations: async () => registrations },
  });

  startViewerProxyServiceWorkerCleanup();

  await vi.waitFor(() =>
    expect(waitingProxyWorker.unregister).toHaveBeenCalledOnce(),
  );
  expect(activeProxyWorker.unregister).toHaveBeenCalledOnce();
  expect(appWorker.unregister).not.toHaveBeenCalled();
});

it("does nothing in a browser without service workers", () => {
  vi.stubGlobal("navigator", {});
  expect(() => startViewerProxyServiceWorkerCleanup()).not.toThrow();
});
