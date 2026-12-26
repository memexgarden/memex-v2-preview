// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { setupHotUiReload } from "./content-script-hot-ui";

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const requests: {
    reply: PromiseWithResolvers<Response>;
    signal?: AbortSignal | null;
  }[] = [];
  vi.stubGlobal("chrome", {
    runtime: { getURL: (path: string) => `chrome-extension://test/${path}` },
  });
  vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
    const reply = Promise.withResolvers<Response>();
    requests.push({ reply, signal: init?.signal });
    return reply.promise;
  });
  const reloadErrors: unknown[] = [];
  const reloads: string[] = [];
  const dispose = setupHotUiReload({
    getCurrentUiVersion: () => null,
    getFailedUiVersion: () => null,
    handleReloadError: (error) => reloadErrors.push(error),
    reloadUi: async (reason) => {
      reloads.push(reason);
      return { status: "ok", version: "2" };
    },
  });
  window.dispatchEvent(new Event("focus"));
  return { requests, reloadErrors, reloads, dispose };
}

it("mounts the UI again when a new version is there", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const { requests, reloads, reloadErrors, dispose } = setup();
  requests[0].reply.resolve(Response.json({ version: "2" }));
  await vi.waitFor(() => expect(reloads).toEqual(["initial-mount-recovery"]));
  expect(reloadErrors).toEqual([]);
  dispose();
});

it("stops the version request with the page UI and reports nothing", async () => {
  const { requests, reloadErrors, dispose } = setup();
  dispose();
  expect(requests[0].signal?.aborted).toBe(true);
  requests[0].reply.reject(new Error("Failed to fetch"));
  await new Promise((resolve) => setTimeout(resolve));
  expect(reloadErrors).toEqual([]);
});
