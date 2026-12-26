import { MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE } from "./welcome-screen-helpers";
import { setupWelcomeScreenTest } from "./test-welcome-screen-setup";

const site = "https://example.com/article";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it.each([
  { outcome: "missing", replacement: "https://example.com/next" },
  { outcome: "rejected", replacement: site },
])(
  "keeps a $outcome source from the previous open off the replacement",
  async ({ outcome, replacement }) => {
    const t = await setupWelcomeScreenTest();
    const capture = vi.spyOn(t.app.services.errorHandling, "captureError");
    const cache = t.app.background.mobileContentScriptCache;
    const read = cache.getReadySource;
    const fetch = vi.spyOn(t.app.services.mobileContentScript, "fetch");
    fetch.mockRejectedValue(new Error("Offline"));
    const previous = Promise.withResolvers<void>();
    // Delay delivery of the old page's post-refresh read across the next open.
    const source = vi
      .spyOn(cache, "getReadySource")
      .mockImplementation(async () => {
        const result = await read();
        if (fetch.mock.calls.length) await previous.promise;
        return result;
      });
    t.openPage(site);
    await vi.advanceTimersByTimeAsync(0);
    source.mockRestore();

    const current = Promise.withResolvers<never>();
    fetch.mockReturnValue(current.promise);
    t.openPage(replacement);
    await vi.advanceTimersByTimeAsync(0);
    const failure = new Error("Source read failed");
    if (outcome === "rejected") previous.reject(failure);
    else previous.resolve();
    await vi.advanceTimersByTimeAsync(0);

    if (outcome === "rejected") {
      expect(capture).toHaveBeenCalledWith(failure, {
        context: "child-webview:sidebar-runtime-refresh",
        errorClass: "yellow",
      });
    }
    const unavailable = () =>
      capture.mock.calls.filter(
        ([, options]) =>
          options?.context ===
          "child-webview:sidebar-runtime-source-unavailable",
      );
    expect(t.logic.state.childRuntimeErrorMessage).toBeNull();
    expect(unavailable()).toHaveLength(0);
    current.reject(new Error("Offline"));
    await vi.advanceTimersByTimeAsync(0);
    expect(t.logic.state.childRuntimeErrorMessage).toBe(
      MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE,
    );
    expect(unavailable()).toHaveLength(1);
    await t.logic.cleanup();
  },
);
