// @vitest-environment jsdom
// @vitest-environment-options { "url": "chrome-extension://jafcdndekgfbdajgmkiogbjackacckdp/options.html#auth" }
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { createClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  inject,
  it,
  vi,
} from "vitest";

import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/types";
import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import { testPublishableKey } from "../../../../../testing/e2e/pglite/project";
import {
  takeTestServer,
  type TestServerAccess,
} from "../../../../../testing/e2e/pglite/test-server";
import type { AuthBackgroundRemoteInterface } from "../logic/types";
import { authUser, createAuthBackground } from "../utils/test-auth-background";
import { AuthPage } from ".";
import { closeAuthPages, createAuthPageLogic } from "./test-auth-page-logic";

const PUBLIC_ORIGIN = "https://memex.example";
const CLOSED =
  "The sign-in did not finish. Finish it in its window, or try again.";
const BLOCKED =
  "The browser blocked the sign-in window. Allow popups for Memex, then try again.";
const cleanups: (() => void)[] = [];

let testServer: TestServerAccess;
beforeAll(async () => {
  testServer = await takeTestServer(inject("testServerPool"));
}, 60_000);
afterAll(() => testServer?.giveBack());

async function signUp() {
  const db = createClient<CommonDatabase>(
    testServer.origin,
    testPublishableKey,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        storageKey: crypto.randomUUID(),
      },
      global: { fetch: testServer.fetch },
    },
  );
  const { data, error } = await db.auth.signUp({
    email: `${crypto.randomUUID()}@example.com`,
    password: crypto.randomUUID(),
  });
  if (error || !data.user) throw error ?? new Error("The sign-up has no user");
  const { id, email } = data.user;
  await testServer.sql.query(
    "insert into public.user_profiles (id, email) values ($1, $2) on conflict (id) do nothing",
    [id, email],
  );
  return {
    account: authUser(id, { email }),
    userStorage: setupStorage({ database: createDatabaseService(db) }).user,
  };
}

beforeEach(() => {
  // The page closes its tab after the sign-in, which would end jsdom.
  vi.spyOn(window, "close").mockImplementation(() => {});
  // An installed extension has the stored settings of its server.
  vi.stubGlobal(MEMEX_RUNTIME_CONFIG_GLOBAL, {
    publicOrigin: PUBLIC_ORIGIN,
    capabilities: { oauthProviders: ["google", "twitter"] },
  });
});

afterEach(async () => {
  cleanup();
  await closeAuthPages();
  cleanups.splice(0).forEach((stop) => stop());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** The sign-in page of the extension with its RPC to the real background. */
async function openSignInPage({ isGuest = false } = {}) {
  const { account, userStorage } = await signUp();
  const guest = isGuest ? (await signUp()).account : null;
  vi.useFakeTimers();
  const background = createAuthBackground({
    userStorage,
    signedInAs: guest && { ...guest, isAnonymous: true },
    sessionLink: true,
    getActiveBackendProfile: async () =>
      ({
        discovery: { publicOrigin: PUBLIC_ORIGIN, appUrl: PUBLIC_ORIGIN },
      }) as never,
  });
  await background.logic.initialize();
  const { runtime } = installFakeChromeRuntime({ callingTabId: 42 });
  // Chrome gives the events of the background to the open pages.
  Object.assign(runtime, {
    sendMessage: async (message: unknown) =>
      runtime.onMessage.emit(message, {}, () => {}),
  });
  Object.assign(chrome.tabs, {
    query: (_filter: unknown, resume: (tabs: unknown[]) => void) => resume([]),
  });
  const transport = new WebExtensionRpcTransport({});
  const unregister = createRpcServer(transport, { auth: background.logic });
  cleanups.push(() => {
    unregister();
    transport.destroy();
  });
  const { auth } = createRpcClient<{ auth: AuthBackgroundRemoteInterface }>(
    transport,
  );
  const page = createAuthPageLogic({
    isWebApp: false,
    authModule: auth,
    adminUpdate: {
      setupState: () => Effect.succeed({ needsAdmin: false } as never),
      createSetupAdmin: () => Effect.void,
    },
  });
  const { mobileOAuthBridge: _, ...props } = page.logic.getAuthPageProps();
  const windows: { url: URL; closed: boolean; close: () => void }[] = [];
  const open = vi.spyOn(window, "open").mockImplementation((url) => {
    const opened = {
      url: new URL(String(url)),
      closed: false,
      close: () => {
        opened.closed = true;
      },
    };
    windows.push(opened);
    return opened as never;
  });
  renderInApp(
    <OverlayEnvironmentProvider anchor={document.body}>
      <ThemeProvider theme="light">
        <AuthPage {...props} />
      </ThemeProvider>
    </OverlayEnvironmentProvider>,
  );
  await wait(0);

  const { server, authListeners } = background;
  return {
    ...background,
    account,
    guest,
    windows,
    open,
    onSuccess: page.onSuccess,
    click: async (name: RegExp) => {
      fireEvent.click(screen.getByRole("button", { name }));
      await wait(0);
    },
    /** What the web app in the window sends after the sign-in. */
    answer: async ({
      from = windows.at(-1)!,
      origin = PUBLIC_ORIGIN,
      requestId = from.url.searchParams.get("requestId"),
    }: {
      from?: (typeof windows)[number];
      origin?: string;
      requestId?: string | null;
    } = {}) => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin,
          source: from as never,
          data: {
            type: "MEMEX_AUTH_TOKEN",
            requestId,
            session: server.session,
          },
        }),
      );
      await wait(0);
    },
    /** The web app signed in, and its sign-in link reaches the background. */
    signInThroughLink: async () => {
      server.linkedSession = { user: account };
      authListeners.send(null);
      await act(() =>
        vi.waitFor(() => expect(server.authUser?.uid).toBe(account.uid)),
      );
      authListeners.send(server.authUser);
      await wait(0);
    },
    sessionsTaken: () =>
      background.trace.filter((line) =>
        line.startsWith("auth.loginWithCustomToken"),
      ).length,
  };
}

const alertText = () => screen.queryByRole("alert")?.textContent;
const heading = (name: string) => screen.queryByRole("heading", { name });
const google = () => screen.getByRole("button", { name: /Google/ });

it("signs in with the session of its own window only", async () => {
  const page = await openSignInPage();
  await page.click(/Google/);
  const [opened] = page.windows;
  expect(opened!.url.origin + opened!.url.pathname).toBe(
    `${PUBLIC_ORIGIN}/auth`,
  );
  expect(opened!.url.searchParams.get("startOAuth")).toBe("google");
  // The person can need minutes at the provider.
  await wait(10 * 60_000);
  expect(alertText()).toBeUndefined();

  await page.answer({ origin: "https://evil.example" });
  await page.answer({ requestId: "another-request" });
  await page.answer({
    from: { ...opened!, closed: false },
  });
  expect(page.sessionsTaken()).toBe(0);

  page.server.signInAs = page.account;
  await page.answer();
  await act(() =>
    vi.waitFor(() =>
      expect(page.onSuccess).toHaveBeenCalledExactlyOnceWith({
        isNewUser: false,
      }),
    ),
  );
  expect(page.sessionsTaken()).toBe(1);
  expect(opened!.closed).toBe(true);
  expect(page.trace).not.toContain("offscreen.ensure");
});

it("says that the window closed, after a short wait for the sign-in link", async () => {
  const page = await openSignInPage();
  await page.click(/Google/);
  page.windows[0]!.close();
  await wait(1_000);
  // The person can go on at once.
  expect(google()).toHaveProperty("disabled", false);
  expect(alertText()).toBeUndefined();

  await wait(5_000);

  expect(alertText()).toBe(CLOSED);
  expect(page.onSuccess).not.toHaveBeenCalled();
});

it("signs in through the link when a page of the provider cut off the window", async () => {
  const page = await openSignInPage();
  await page.click(/X/);
  // Such a page has a Cross-Origin-Opener-Policy header. The window stays
  // open for the person, and this page sees it as closed.
  page.windows[0]!.closed = true;
  await wait(1_000);

  await page.signInThroughLink();

  await act(() => vi.waitFor(() => expect(page.onSuccess).toHaveBeenCalled()));
  await wait(60_000);
  expect(page.onSuccess).toHaveBeenCalledOnce();
  expect(alertText()).toBeUndefined();
});

it("signs in through the link also after the message about the window", async () => {
  const page = await openSignInPage();
  await page.click(/X/);
  page.windows[0]!.closed = true;
  await wait(60_000);
  expect(alertText()).toBe(CLOSED);

  await page.signInThroughLink();

  await act(() =>
    vi.waitFor(() => expect(page.onSuccess).toHaveBeenCalledOnce()),
  );
  expect(screen.queryByRole("heading", { name: "Login successful" })).not.toBe(
    null,
  );
  expect(alertText()).toBeUndefined();
});

it("shows no message when the window closes after the link signed in", async () => {
  const page = await openSignInPage();
  await page.click(/X/);
  await page.signInThroughLink();
  await act(() =>
    vi.waitFor(() => expect(page.onSuccess).toHaveBeenCalledOnce()),
  );

  page.windows[0]!.closed = true;
  await wait(60_000);

  expect(heading("Login successful")).not.toBeNull();
  expect(alertText()).toBeUndefined();
});

const EMAIL = /Continue with email/;
const LOG_IN = /Already have an account/;

it.each([
  { step: "opens the email form", before: [], next: EMAIL },
  { step: "goes to the log-in", before: [EMAIL], next: LOG_IN },
  {
    step: "asks for a new password",
    before: [EMAIL, LOG_IN],
    next: /Forgot password/,
  },
])(
  "shows no message about the window when the person $step",
  async ({ before, next }) => {
    const page = await openSignInPage();
    for (const button of before) await page.click(button);
    await page.click(/Google/);
    page.windows[0]!.close();
    await wait(1_000);

    await page.click(next);
    await wait(60_000);

    expect(alertText()).toBeUndefined();
  },
);

it("starts again during the wait, and ignores the window before", async () => {
  const page = await openSignInPage();
  await page.click(/Google/);
  page.windows[0]!.closed = true;
  await wait(1_000);
  await page.click(/Google/);
  expect(page.windows).toHaveLength(2);

  await wait(60_000);
  // The message about the first window does not come any more.
  expect(alertText()).toBeUndefined();
  await page.answer({ from: page.windows[0] });
  expect(page.sessionsTaken()).toBe(0);

  page.server.signInAs = page.account;
  await page.answer();
  await act(() =>
    vi.waitFor(() => expect(page.onSuccess).toHaveBeenCalledOnce()),
  );
});

it("opens one window for two clicks", async () => {
  const page = await openSignInPage();
  fireEvent.click(google());
  fireEvent.click(google());
  await wait(0);

  expect(page.windows).toHaveLength(1);
});

it("keeps the account that signed in before the window answers", async () => {
  const page = await openSignInPage();
  await page.click(/Google/);
  await page.signInThroughLink();
  page.server.signInAs = authUser("late");

  await page.answer();

  expect(page.sessionsTaken()).toBe(0);
  expect(page.server.authUser?.uid).toBe(page.account.uid);
  expect(page.onSuccess).toHaveBeenCalledOnce();
});

it("explains a blocked window, and the next click works", async () => {
  const page = await openSignInPage();
  page.open.mockReturnValueOnce(null);
  await page.click(/Google/);
  expect(alertText()).toBe(BLOCKED);

  await page.click(/Google/);

  expect(alertText()).toBeUndefined();
  expect(page.windows).toHaveLength(1);
});

it("closes the window with the page and takes no session after it", async () => {
  const page = await openSignInPage();
  await page.click(/Google/);

  cleanup();
  await closeAuthPages();
  expect(page.windows[0]!.closed).toBe(true);
  await wait(1_000);
  await page.answer();

  expect(page.sessionsTaken()).toBe(0);
});

const KEEP_NOTES = "Sign up to keep your notes";
const LEAVE_NOTES = "Continue without your guest notes?";

it("keeps a guest who cancels the question about the notes", async () => {
  const page = await openSignInPage({ isGuest: true });
  expect(heading(KEEP_NOTES)).not.toBeNull();
  await page.click(/Google/);
  expect(heading(LEAVE_NOTES)).not.toBeNull();
  expect(page.windows).toHaveLength(0);

  await page.click(/Cancel/);

  expect(heading(LEAVE_NOTES)).toBeNull();
  expect(heading(KEEP_NOTES)).not.toBeNull();
  expect(google()).toHaveProperty("disabled", false);
  expect(page.windows).toHaveLength(0);
  expect(page.server.authUser?.uid).toBe(page.guest!.uid);
});

it("signs a guest who continues in to the other account, and calls it a login", async () => {
  const page = await openSignInPage({ isGuest: true });
  await page.click(/Google/);
  await page.click(/^Continue$/);
  expect(page.windows).toHaveLength(1);
  expect(heading(KEEP_NOTES)).toBeNull();

  page.server.signInAs = page.account;
  await page.answer();

  await act(() =>
    vi.waitFor(() => expect(page.onSuccess).toHaveBeenCalledOnce()),
  );
  expect(heading("Login successful")).not.toBeNull();
  expect(heading("Sign up successful")).toBeNull();
  expect(page.server.authUser?.uid).toBe(page.account.uid);
});

it("offers a guest the sign-up again after a window that closed", async () => {
  const page = await openSignInPage({ isGuest: true });
  await page.click(/Google/);
  await page.click(/^Continue$/);
  page.windows[0]!.close();
  await wait(6_000);

  expect(alertText()).toBe(CLOSED);
  expect(heading(KEEP_NOTES)).not.toBeNull();
  expect(page.server.authUser?.uid).toBe(page.guest!.uid);
});

it.each([{ isGuest: false }, { isGuest: true }])(
  "offers the sign-in again when the session ends, opened by a guest: $isGuest",
  async ({ isGuest }) => {
    const page = await openSignInPage({ isGuest });
    page.server.signInAs = page.account;
    await page.click(/Google/);
    if (isGuest) await page.click(/^Continue$/);
    await page.answer();
    await act(() =>
      vi.waitFor(() => expect(heading("Login successful")).not.toBeNull()),
    );

    await act(async () => page.authListeners.send(page.account));

    page.server.authUser = null;
    await act(async () => page.authListeners.send(null));
    await wait(0);
    expect(heading("Login successful")).toBeNull();
    expect(heading("Welcome to Memex")).not.toBeNull();

    await page.click(/Google/);
    await page.answer();
    await act(() =>
      vi.waitFor(() => expect(page.onSuccess).toHaveBeenCalledTimes(2)),
    );
    expect(heading("Login successful")).not.toBeNull();
  },
);
