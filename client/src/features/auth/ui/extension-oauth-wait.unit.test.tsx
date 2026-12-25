// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/types";
import { renderInApp } from "@/features/core/logic/use-logic-test-app";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import type { AuthBackgroundRemoteInterface } from "../logic/types";
import {
  MEMEX_OFFSCREEN_AUTH_START,
  type OffscreenAuthStartMessage,
} from "../utils/offscreen-messages";
import { startOffscreenAuth } from "../utils/offscreen-runtime";
import { createAuthBackground, userDoc } from "../utils/test-auth-background";
import { AuthPage } from ".";
import { closeAuthPages, createAuthPageLogic } from "./test-auth-page-logic";

const PUBLIC_ORIGIN = "https://memex.example";
const cleanups: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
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
  const background = createAuthBackground({ users: [userDoc("a")] });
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
  return { ...background, onSuccess };
}

it("signs in when the person needs more than 30 seconds at the provider", async () => {
  const { server, onSuccess } = await startGoogleSignIn();
  await wait(45_000);
  expect(screen.queryByRole("alert")).toBeNull();

  server.signInAs = { uid: "a" } as never;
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
  await wait(1000);

  expect(onSuccess).toHaveBeenCalledExactlyOnceWith({ isNewUser: false });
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
