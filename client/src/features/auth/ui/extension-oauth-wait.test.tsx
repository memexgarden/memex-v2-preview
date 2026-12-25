// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { createClient } from "@supabase/supabase-js";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";

import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/types";
import { renderInApp } from "@/features/core/logic/use-logic-test-app";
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
  startTestServer,
  type TestServer,
} from "../../../../../testing/e2e/pglite/test-server";
import type { AuthBackgroundRemoteInterface } from "../logic/types";
import {
  MEMEX_OFFSCREEN_AUTH_START,
  type OffscreenAuthStartMessage,
} from "../utils/offscreen-messages";
import { startOffscreenAuth } from "../utils/offscreen-runtime";
import { authUser, createAuthBackground } from "../utils/test-auth-background";
import { AuthPage } from ".";
import { closeAuthPages, createAuthPageLogic } from "./test-auth-page-logic";

const PUBLIC_ORIGIN = "https://memex.example";
const cleanups: (() => void)[] = [];

let testServer: TestServer;
beforeAll(async () => {
  testServer = await startTestServer();
}, 60_000);
afterAll(() => testServer?.stop());

/** A new account with a stored profile, and the user storage that reads it. */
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
    capabilities: { oauthProviders: ["google"] },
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

/**
 * The sign-in page of the extension, its RPC to the background, and the
 * offscreen document of the background. Only the provider's page is missing.
 */
async function startGoogleSignIn() {
  const { account, userStorage } = await signUp();
  vi.useFakeTimers();
  const background = createAuthBackground({ userStorage });
  const { webExtension } = background.deps.services;
  const answerBackground = async ({ message }: { message: unknown }) => {
    background.runtimeMessages.send(message as never);
  };
  Object.assign(webExtension, {
    sendRuntimeMessage: async ({
      message,
    }: {
      message: OffscreenAuthStartMessage;
    }) => {
      expect(message.type).toBe(MEMEX_OFFSCREEN_AUTH_START);
      startOffscreenAuth({
        requestId: message.requestId,
        provider: message.provider,
        scopes: message.scopes ?? null,
        webExtension: { sendRuntimeMessage: answerBackground } as never,
        runtimeConfig: { publicOrigin: PUBLIC_ORIGIN } as never,
        logger: { warn: () => {}, error: () => {} } as never,
      });
      return { ok: true };
    },
  });
  await background.logic.initialize();

  installFakeChromeRuntime({ callingTabId: 42 });
  const transport = new WebExtensionRpcTransport({});
  const unregister = createRpcServer(transport, { auth: background.logic });
  cleanups.push(() => {
    unregister();
    transport.destroy();
  });
  const { auth } = createRpcClient<{ auth: AuthBackgroundRemoteInterface }>(
    transport,
  );
  const page = createAuthPageLogic({ isWebApp: false, authModule: auth });
  const onSuccess = vi.fn();
  renderInApp(
    <ThemeProvider theme="light">
      <AuthPage
        logger={{} as never}
        authService={page.logic.getAuthPageProps().authService}
        oauthProviders={["google"]}
        onSuccess={onSuccess}
      />
    </ThemeProvider>,
  );
  await wait(0);
  fireEvent.click(screen.getByRole("button", { name: /Google/ }));
  await wait(0);
  return { ...background, onSuccess, account };
}

it("signs in when the person needs more than 30 seconds at the provider", async () => {
  const { server, onSuccess, account } = await startGoogleSignIn();
  await wait(45_000);
  expect(screen.queryByRole("alert")).toBeNull();

  server.signInAs = account;
  window.dispatchEvent(
    new MessageEvent("message", {
      origin: PUBLIC_ORIGIN,
      source: document.querySelector("iframe")!.contentWindow,
      data: {
        type: "MEMEX_OFFSCREEN_OAUTH_RESULT",
        provider: "google",
        credential: server.session,
      },
    }),
  );

  await act(() =>
    vi.waitFor(() =>
      expect(onSuccess).toHaveBeenCalledExactlyOnceWith({ isNewUser: false }),
    ),
  );
  expect(screen.queryByRole("alert")).toBeNull();
});

it("asks for another try when the page of the provider never answers", async () => {
  const { onSuccess } = await startGoogleSignIn();
  await wait(59_000);
  expect(screen.queryByRole("alert")).toBeNull();

  await wait(1000);

  expect(screen.getByRole("alert").textContent).toBe(
    "The sign-in did not finish. Please try again.",
  );
  expect(onSuccess).not.toHaveBeenCalled();
});
