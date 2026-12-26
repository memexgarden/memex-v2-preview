import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE } from "@app/common/features/auth/types";
import { NativeOAuthService } from "../services/native-oauth-service";
import {
  emptyShareIntent,
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

const API_ORIGIN = "http://127.0.0.1:54321";
const ARTICLE_URL = "https://example.com/article";
const SECOND_URL = "https://example.com/second";
const RECEIPT = { ok: true as const, processingRequestId: "proc-1" };

const base64Url = (value: object) =>
  btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const sessionExpiringIn = (seconds: number): AuthSessionPayload => ({
  accessToken: `${base64Url({ alg: "none" })}.${base64Url({ sub: "user-1", iss: `${API_ORIGIN}/api/v1/auth`, seconds })}.sig`,
  refreshToken: `refresh-${seconds}`,
  expiresAt: Math.floor(Date.now() / 1000) + seconds,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
});

type Setup = Awaited<ReturnType<typeof setupWelcomeScreenTest>>;

const settle = async (t: Setup) => {
  for (let index = 0; index < 30; index++) await t.flush();
};

/** The app opened from the share sheet, with a refresh endpoint that answers `refresh`. */
const setup = async (refresh: () => Promise<Response>) => {
  const t = await setupWelcomeScreenTest({
    inputs: {
      hasShareIntent: true,
      shareIntent: { ...emptyShareIntent, webUrl: ARTICLE_URL },
    },
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(refresh);
  const oauth = new NativeOAuthService({
    platform: "ios",
    apiUrl: API_ORIGIN,
    publishableKey: "",
    googleWebClientId: "",
    googleIosClientId: "",
    isExpoGo: false,
  });
  vi.spyOn(t.app.services.nativeOAuth, "refreshAuthSession").mockImplementation(
    (session) => oauth.refreshAuthSession(session),
  );
  const sendLink = vi
    .spyOn(t.app.services.welcomeCloud, "saveContentEntity")
    .mockResolvedValue(RECEIPT);
  await t.flush();
  return { t, sendLink, auth: t.app.globalLogic.plugins.auth };
};

// The answer of the auth service for a session that ended.
const refuseSession = async () =>
  Response.json(
    {
      code: "session_not_found",
      message: "Session expired. Sign in again.",
    },
    { status: 401 },
  );

const isWaitingForSignIn = ({ t, auth }: Awaited<ReturnType<typeof setup>>) =>
  t.logic.isSharedSaveWaitingForSignIn(t.logic.state, {
    hasAuthSession: auth.state.hasAuthSession,
    hasUsableSession: auth.state.currentAuthSession != null,
  });

/** The sign-in page in the auth web view reports the new session. */
const signInOnAuthPage = async (t: Setup) => {
  t.viewModel().handleAuthWebViewMessage(
    webViewMessage(t.logic.state.authWebViewState!.url, {
      type: MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE,
      session: sessionExpiringIn(3600),
    }),
  );
  await settle(t);
};

// The first test of a file loads the app modules: a busy machine needs time.
vi.setConfig({ testTimeout: 30_000 });

describe("WelcomeScreenLogic share without a valid session", () => {
  let test: Awaited<ReturnType<typeof setup>>;

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(async () => {
    await test.t.logic.cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows the sign-in page for a refused session and sends every unsent link after it", async () => {
    test = await setup(refuseSession);
    const { t, sendLink, auth } = test;
    // A first link that could not be sent stays on the device.
    sendLink.mockRejectedValueOnce(new Error("Server down"));
    auth.setNativeAuthSession(sessionExpiringIn(3600));
    await settle(t);
    expect(t.logic.state.linkSaveQueue.items).toMatchObject([
      { url: ARTICLE_URL, status: "failed" },
    ]);
    sendLink.mockClear();

    auth.setNativeAuthSession(sessionExpiringIn(-60));
    t.logic.receiveInputs(
      t.nextInputs({
        shareIntent: { ...emptyShareIntent, webUrl: SECOND_URL },
      }),
    );
    await settle(t);

    expect(sendLink).not.toHaveBeenCalled();
    expect(auth.state.currentAuthSession).toBeNull();
    expect(new URL(t.logic.state.authWebViewState!.url).pathname).toBe("/auth");
    expect(isWaitingForSignIn(test)).toBe(true);

    await signInOnAuthPage(t);

    expect(sendLink.mock.calls.map(([params]) => params.url).sort()).toEqual([
      ARTICLE_URL,
      SECOND_URL,
    ]);
    expect(t.logic.state.authWebViewState).toBeNull();
    expect(t.logic.state.linkSaveQueue.items).toEqual([]);
    expect(t.logic.state.sharedSavePage?.processingRequestId).toBe("proc-1");
    expect(isWaitingForSignIn(test)).toBe(false);
  });

  it("saves a link that was shared while signed out once the person signs in", async () => {
    test = await setup(refuseSession);
    const { t, sendLink, auth } = test;
    // The stored session is still loading: the screen stays optimistic.
    expect(isWaitingForSignIn(test)).toBe(false);
    auth.setNativeAuthSession(null);
    await settle(t);
    expect(t.logic.state.authWebViewState).not.toBeNull();
    expect(isWaitingForSignIn(test)).toBe(true);

    // The person closes the page, then asks for it again.
    t.viewModel().closeAuthWebView();
    expect(t.logic.state.authWebViewState).toBeNull();
    t.logic.promptSaveSignIn();
    await signInOnAuthPage(t);

    expect(sendLink).toHaveBeenCalledTimes(1);
    expect(t.logic.state.sharedSavePage?.processingRequestId).toBe("proc-1");
  });

  it("keeps the session when the refresh fails for another reason and retries the shared link", async () => {
    test = await setup(async () => {
      throw new TypeError("Network request failed");
    });
    const { t, sendLink, auth } = test;
    auth.setNativeAuthSession(sessionExpiringIn(-60));
    await settle(t);

    expect(auth.state.currentAuthSession).not.toBeNull();
    expect(t.logic.state.authWebViewState).toBeNull();
    expect(t.logic.getFailedSharedSave(t.logic.state)?.error).toBe(
      "Network request failed",
    );

    vi.mocked(globalThis.fetch).mockImplementation(async () => {
      const session = sessionExpiringIn(3600);
      return Response.json({
        access_token: session.accessToken,
        refresh_token: session.refreshToken,
        token_type: "bearer",
        expires_at: session.expiresAt,
        user: { id: "user-1" },
      });
    });
    t.logic.retryFailedSaveUrlRequest();
    await settle(t);

    expect(sendLink).toHaveBeenCalledTimes(1);
    expect(t.logic.getFailedSharedSave(t.logic.state)).toBeUndefined();
  });
});
