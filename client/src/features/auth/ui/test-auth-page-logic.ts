import { vi } from "vitest";

import type { AdminUpdateServiceInterface } from "@/features/self-hosting/services/types";
import type { AuthBackgroundRemoteInterface } from "../logic/types";
import { ChatgptLoginService } from "../services/chatgpt-login-service";
import { ClaudeLoginService } from "../services/claude-login-service";
import { GrokLoginService } from "../services/grok-login-service";
import type { SubscriptionLoginFactories } from "../services/types";
import { AuthPageLogic } from "./auth-page-logic";
import type { AuthPageLogicDependencies } from "./auth-page-logic-types";

type AuthEvent =
  | { type: "migrationStateChanged"; state: string }
  | { type: "authStateChanged"; hasAuthSession: boolean };

const pages: AuthPageLogic[] = [];

/** Closes the pages of a test: an open page still listens on the shared window. */
export async function closeAuthPages(): Promise<void> {
  await Promise.all(pages.splice(0).map((page) => page.cleanup()));
}

/** An auth page Logic with fake background modules, inside the given native host. */
export function createAuthPageLogic({
  hasNativeOAuth = false,
  isWebApp = true,
  subscriptionOAuthProviders = [] as string[],
  inputs = {} as Partial<AuthPageLogicDependencies>,
  adminUpdate = {} as Pick<
    AdminUpdateServiceInterface,
    "setupState" | "createSetupAdmin"
  >,
  /** The real auth module of `createAuthBackground`, in place of the fake one. */
  authModule = undefined as AuthBackgroundRemoteInterface | undefined,
} = {}) {
  const authListeners = new Set<(event: AuthEvent) => void>();
  const auth = {
    getCurrentAuthUser: vi.fn(async (): Promise<unknown> => null),
    getCurrentUser: vi.fn(async () => null),
    convertAnonymousUserWithEmailAndPassword: vi.fn(async () => ({
      isNewUser: true,
    })),
    authWithEmailAndPassword: vi.fn(async () => ({ isNewUser: false })),
    sendPasswordResetEmail: vi.fn(async () => {}),
    updatePassword: vi.fn(async () => {}),
    fetchSignInMethodsForEmail: vi.fn(async () => []),
    linkOAuthIdentity: vi.fn(async (): Promise<unknown> => undefined),
    requestOAuth: vi.fn(async (): Promise<unknown> => undefined),
    loginWithToken: vi.fn(async () => ({ isNewUser: true })),
    completeOAuthFromCallbackUrl: vi.fn(async () => ({ isNewUser: false })),
    refreshIdToken: vi.fn(async () => ({ accessToken: "access-1" })),
    waitForSync: vi.fn(async () => {}),
    events: {
      listen: vi.fn((listener: (event: AuthEvent) => void) => {
        authListeners.add(listener);
        return () => authListeners.delete(listener);
      }),
    },
  };
  const captureError = vi.fn();
  const postMessage = vi.fn(async (_payload: string) => {});
  const onSuccess = vi.fn();
  const openSupportChat = vi.fn(async (_params: unknown) => {});
  const themeListeners = new Set<() => void>();
  const themePreference = {
    state: { colorThemePreference: "dark" as string | undefined },
    subscribe: (listener: () => void) => {
      themeListeners.add(listener);
      return () => themeListeners.delete(listener);
    },
    setPreference: vi.fn(async () => {}),
  };
  const subscriptionLogins = {
    createChatgptLogin: vi.fn((deps) => new ChatgptLoginService(deps)),
    createClaudeLogin: vi.fn((deps) => new ClaudeLoginService(deps)),
    createGrokLogin: vi.fn((deps) => new GrokLoginService(deps)),
  } satisfies SubscriptionLoginFactories;
  const logic = new AuthPageLogic({
    services: {
      logger: {},
      icons: { getIconURL: () => "logo.svg" },
      runtimeConfig: { isEmulator: false },
      authPageBuildConfig: { subscriptionOAuthProviders, isWebApp },
      nativeAuthBridge: { postMessage },
      adminUpdate,
    },
    subscriptionLogins,
    bgModules: {
      auth: authModule ?? auth,
      errorHandling: { events: { emitDetached: captureError } },
    },
    storage: {},
    themePreference,
    initialInputs: {
      onSuccess,
      uiCapabilities: {
        auth: {
          getNativeHostEnvironment: () =>
            hasNativeOAuth
              ? { presentation: "touch", capabilities: { nativeOAuth: true } }
              : null,
          postAuthWebViewReady: vi.fn(),
        },
        supportChat: { openSupportChat },
      },
      ...inputs,
    },
  } as never);
  pages.push(logic);

  return {
    logic,
    auth,
    captureError,
    postMessage,
    onSuccess,
    openSupportChat,
    themePreference,
    subscriptionLogins,
    emitAuthEvent: (event: AuthEvent) =>
      authListeners.forEach((listener) => listener(event)),
    emitThemeChange: () => themeListeners.forEach((listener) => listener()),
    /** The messages that the page sent to the native app. */
    nativeMessages: () =>
      postMessage.mock.calls.map(
        ([payload]) => JSON.parse(payload) as Record<string, unknown>,
      ),
  };
}

/** Replaces `window.location.replace`, which jsdom cannot navigate. */
export function stubLocationReplace() {
  const replace = vi.fn((_url: string) => {});
  const browserWindow = window;
  const read = (target: object, key: PropertyKey) => {
    const value: unknown = Reflect.get(target, key, target);
    if (typeof value !== "function") return value;
    // Browser methods need their real receiver; classes stay as they are.
    return Object.hasOwn(value, "prototype")
      ? value
      : (value.bind(target) as unknown);
  };
  const location = new Proxy(
    {},
    {
      get: (_target, key) =>
        key === "replace" ? replace : read(browserWindow.location, key),
    },
  );
  vi.stubGlobal(
    "window",
    new Proxy(browserWindow, {
      get: (target, key) => (key === "location" ? location : read(target, key)),
    }),
  );
  return replace;
}
