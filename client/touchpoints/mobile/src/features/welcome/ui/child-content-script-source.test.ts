import { MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE } from "./welcome-screen-helpers";
import { setupWelcomeScreenTest } from "./test-welcome-screen-setup";

const site = "https://example.com/article";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it.each(["https://example.com/next", site])(
  "keeps the previous page's failed refresh off a new open of %s",
  async (replacement) => {
    const t = await setupWelcomeScreenTest();
    const capture = vi.spyOn(t.app.services.errorHandling, "captureError");
    const previous = Promise.withResolvers<never>();
    const current = Promise.withResolvers<never>();
    const fetch = vi.spyOn(t.app.services.mobileContentScript, "fetch");
    fetch
      .mockReturnValueOnce(previous.promise)
      .mockReturnValue(current.promise);
    t.openPage(site);
    await vi.advanceTimersByTimeAsync(0);

    // The initial load and the page refresh share one fetch but finish separately.
    const unsubscribe = t.logic.subscribe(() => {
      if (
        t.logic.state.childRuntimeErrorMessage !==
        MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE
      ) {
        return;
      }
      unsubscribe();
      t.openPage(replacement);
    });
    const failure = new Error("Offline");
    previous.reject(failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.logic.state.childWebViewState?.openedUrl).toBe(replacement);
    expect(capture).toHaveBeenCalledWith(
      failure,
      expect.objectContaining({
        context: "mobile-sidebar-runtime-cache:manifest-refresh:dev-fallback",
      }),
    );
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
