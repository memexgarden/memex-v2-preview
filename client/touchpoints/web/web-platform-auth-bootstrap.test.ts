// @vitest-environment happy-dom
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type { AuthUser } from "@app/common/features/auth/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import {
  authUser,
  createAuthBackground,
} from "@/features/auth/utils/test-auth-background";
import {
  exchangeOAuthCodeFromUrl,
  initializeWebPlatformAuthAndModules,
} from "./web-platform-auth-bootstrap";

type BgServices = Parameters<typeof exchangeOAuthCodeFromUrl>[0]["bgServices"];
type Modules = Parameters<
  typeof initializeWebPlatformAuthAndModules
>[0]["modules"];

let logged: { mockRestore(): void };
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockReturnValue();
  onTestFinished(() => logged.mockRestore());
});

class PageInteractions extends Logic<object, object> {
  refreshForCurrentUser = vi.fn(async () => {});

  constructor() {
    super({ deps: {}, initialState: {} });
  }
}

/** The real auth Logic of the page. The auth service behind it is a fake. */
function createPage() {
  const background = createAuthBackground({ signedInAs: authUser("reader-a") });
  const captured: [string, string | undefined][] = [];
  const bgServices = {
    auth: background.deps.services.auth,
    errorHandling: {
      captureError: (error: Error, options?: { context?: string }) =>
        void captured.push([error.message, options?.context]),
    },
  } as unknown as BgServices;
  const pageInteractions = new PageInteractions();
  const start = (isPageShown: boolean) =>
    initializeWebPlatformAuthAndModules({
      bgServices,
      modules: {
        auth: background.logic,
        pageInteractions,
      } as unknown as Modules,
      globalLogic: { whenDeferredBootReleased: async () => {} },
      restoreInitialAuthSession: async () => {},
      shouldDeferBootBundleUntilSearchSettled: false,
      isPageShown,
      demoMode: null,
      anonymousLandingDemo: false,
      initialLocationSearch: "",
    });
  const signIn = (user: AuthUser) => {
    background.server.authUser = user;
    background.authListeners.send(user);
  };
  return { background, bgServices, captured, pageInteractions, start, signIn };
}

/** The auth client of the browser refuses its first listener. */
function failFirstAuthStart({ deps }: ReturnType<typeof createAuthBackground>) {
  const { auth } = deps.services;
  const listen = auth.onAuthStateChanged;
  auth.onAuthStateChanged = () => {
    auth.onAuthStateChanged = listen;
    throw new Error("storage blocked");
  };
}

it("starts the modules for the next account when the first start failed on a shown page", async () => {
  const page = createPage();
  failFirstAuthStart(page.background);
  await page.start(true);
  expect(page.captured).toEqual([
    ["storage blocked", "web-platform-setup:start-modules"],
  ]);
  expect(page.pageInteractions.refreshForCurrentUser).not.toHaveBeenCalled();

  page.signIn(authUser("reader-b"));
  await vi.waitFor(() =>
    expect(page.pageInteractions.refreshForCurrentUser).toHaveBeenCalledOnce(),
  );
});

it("fails the setup of a page that does not show yet", async () => {
  const page = createPage();
  failFirstAuthStart(page.background);

  await expect(page.start(false)).rejects.toThrow("storage blocked");
  expect(page.captured).toEqual([]);
});

it("reports a sign-in code that the server refuses", async () => {
  const { bgServices, captured } = createPage();
  Object.assign(bgServices.auth, {
    exchangeOAuthCodeForSession: async () => {
      throw new Error("code expired");
    },
  });

  await expect(
    exchangeOAuthCodeFromUrl({
      bgServices,
      queryParams: new URLSearchParams("code=1"),
      oauthCode: "1",
    }),
  ).resolves.toEqual({});
  expect(captured).toEqual([
    ["code expired", "web-platform-setup:oauth-code-exchange"],
  ]);
});

it("exchanges a sign-in code and removes it from the address", async () => {
  window.history.replaceState(null, "", "/dashboard?code=1&state=2&tab=notes");
  const { bgServices, captured } = createPage();
  Object.assign(bgServices.auth, {
    exchangeOAuthCodeForSession: async () => ({
      providerToken: "token",
      providerRefreshToken: null,
    }),
  });

  await expect(
    exchangeOAuthCodeFromUrl({
      bgServices,
      queryParams: new URLSearchParams(window.location.search),
      oauthCode: "1",
    }),
  ).resolves.toEqual({ providerToken: "token", providerRefreshToken: null });
  expect(window.location.search).toBe("?tab=notes");
  expect(captured).toEqual([]);
});
