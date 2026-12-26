// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/types";
import { createAuthBackground } from "@/features/auth/utils/test-auth-background";
import { buildTestUser } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import {
  openPage,
  reportsOf,
  settle,
  waitForCall,
} from "./test-fixtures/web-app-inner-page";

const RELAY_SEARCH = "?mode=auth&requestId=request-1";
const REFRESH = "auth.refreshIdToken";
const LINK = "auth.linkExtensionSession";

/** The page that opened this popup, and the native app around the page. */
function watchWindow() {
  const opener = { postMessage: vi.fn() };
  const close = vi.spyOn(window, "close").mockReturnValue();
  vi.stubGlobal("opener", opener);
  const app = { postMessage: vi.fn() };
  vi.stubGlobal("ReactNativeWebView", app);
  vi.stubGlobal("__memexHostEnvironment", {
    presentation: "touch",
    deviceType: "phone",
    capabilities: {
      nativeShell: true,
      nativeOAuth: true,
      nativePurchases: true,
      nativeRestorePurchases: true,
      nativeShare: true,
      nativeBrowser: true,
    },
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    close.mockRestore();
  });
  const sessions = () =>
    app.postMessage.mock.calls
      .map(([message]) => JSON.parse(message as string))
      .filter(({ session }) => session)
      .map(({ session }) => session.accessToken);
  return { opener, close, sessions };
}

it("sends the session to the opener, then closes the popup", async () => {
  const { opener, close } = watchWindow();
  const page = await openPage({ pathname: "/auth", search: RELAY_SEARCH });
  await page.logic.initialize();

  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce(), 3_000);
  expect(opener.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ requestId: "request-1" }),
    window.location.origin,
  );
});

/** The sign-in window of a provider that separates it from its opener. */
async function openSeparatedWindow(
  prepare: (background: ReturnType<typeof createAuthBackground>) => unknown,
) {
  const { close } = watchWindow();
  vi.stubGlobal("opener", null);
  vi.stubGlobal(MEMEX_RUNTIME_CONFIG_GLOBAL, {
    publicOrigin: window.location.origin,
  });
  const page = await openPage(
    { pathname: "/auth", search: RELAY_SEARCH },
    prepare,
    { sessionLink: true, isWebApp: true },
  );
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  await page.background.logic.initialize();
  await page.logic.initialize();
  return { close, page };
}

it("keeps a window without an opener open until the extension can sign in", async () => {
  let release = () => {};
  const { close, page } = await openSeparatedWindow((background) => {
    release = background.hold(LINK);
  });
  await vi.advanceTimersByTimeAsync(3_000);
  expect(close).not.toHaveBeenCalled();

  release();
  await vi.advanceTimersByTimeAsync(900);
  expect(close).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(close).toHaveBeenCalledOnce();
  expect(page.capturedErrors).toEqual([]);
});

it("closes a window without an opener after 6 seconds when the link hangs, and reports it", async () => {
  const { close, page } = await openSeparatedWindow((background) => {
    background.hold(LINK);
    background.hold(REFRESH);
  });
  await vi.advanceTimersByTimeAsync(5_900);
  expect(close).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);

  expect(close).toHaveBeenCalledOnce();
  expect(reportsOf(page)).toEqual([
    [expect.any(String), "Sign-in window: wait for the extension sign-in link"],
  ]);
});

it("closes a window without an opener when the link fails, and reports it once", async () => {
  const { close, page } = await openSeparatedWindow((background) => {
    background.failures.set(LINK, new Error("link failed"));
  });
  await vi.advanceTimersByTimeAsync(1_100);

  expect(close).toHaveBeenCalledOnce();
  expect(
    page.background.trace.filter((entry) => entry.startsWith("capture")),
  ).toEqual(["capture link failed | Extension sign-in link"]);
  expect(page.capturedErrors).toEqual([]);
});

it("gives no session to the opener or the native app after a sign-out", async () => {
  const { opener, close, sessions } = watchWindow();
  const page = await openPage({ pathname: "/auth", search: RELAY_SEARCH });
  const release = page.background.hold(REFRESH);
  await page.logic.initialize();
  await waitForCall(page.background.trace, REFRESH);
  page.logic.receiveInputs({
    ...page.initialInputs,
    user: null,
    hasAuthSession: false,
  });
  release();
  await settle();

  expect(opener.postMessage).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(sessions()).toEqual([]);
});

it.each([
  ["the account that asked", true],
  ["another account", false],
])("handles an X link that %s started", async (_name, isSameAccount) => {
  const replace = vi
    .spyOn(window.location, "replace")
    .mockImplementation(() => {});
  onTestFinished(() => replace.mockRestore());
  const accountId = isSameAccount ? buildTestUser().id : "other-account";
  const page = await openPage({
    search: `?startXLink=request-1&xLinkAccount=${accountId}`,
  });
  await page.logic.initialize();
  await settle();

  const links = page.background.trace.filter((entry) =>
    entry.startsWith("auth.linkOAuthIdentity"),
  );
  expect(links).toHaveLength(isSameAccount ? 1 : 0);
  // The return page gives the settings page the session, which it refuses.
  expect(replace.mock.calls).toEqual(
    isSameAccount
      ? []
      : [[`${window.location.origin}/dashboard?mode=auth&requestId=request-1`]],
  );
});

it("closes the popup when it cannot read the session, and reports it", async () => {
  const { close } = watchWindow();
  const page = await openPage({ pathname: "/auth", search: RELAY_SEARCH });
  page.background.failures.set(REFRESH, new Error("server down"));
  await page.logic.initialize();

  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce(), 3_000);
  expect(reportsOf(page)).toContainEqual([
    "server down",
    "web-app:relayAuthSession",
  ]);
});

it("gives the native app the session of the account", async () => {
  const { sessions } = watchWindow();
  const page = await openPage();
  await page.logic.initialize();

  await vi.waitFor(() => expect(sessions()).toEqual(["access"]));
});
