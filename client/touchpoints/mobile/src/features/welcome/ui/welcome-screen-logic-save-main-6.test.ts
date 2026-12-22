import type {
  WebViewNavigationEvent,
  WebViewOpenWindowEvent,
} from "react-native-webview/lib/WebViewTypes";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
  MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  emptyShareIntent,
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

const API_ORIGIN = "http://127.0.0.1:54321";
const ARTICLE_URL = "https://example.com/article";
const NO_CREDITS_CODE = "SAVE_CONTENT_INSUFFICIENT_CREDITS";

const base64Url = (value: object) =>
  btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const makeSession = (userId: string): AuthSessionPayload => ({
  accessToken: `${base64Url({ alg: "HS256" })}.${base64Url({ sub: userId, iss: `${API_ORIGIN}/api/v1/auth` })}.sig`,
  refreshToken: `refresh-${userId}`,
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
});

type Setup = Awaited<ReturnType<typeof setupWelcomeScreenTest>>;

/** With `share`, the app starts from a shared link, as the share sheet does. */
const setup = async (options: { share?: boolean } = {}): Promise<Setup> => {
  const t = await setupWelcomeScreenTest({
    inputs: options.share
      ? {
          hasShareIntent: true,
          shareIntent: { ...emptyShareIntent, webUrl: ARTICLE_URL },
        }
      : {},
  });
  await t.flush();
  return t;
};

const settle = async (t: Setup) => {
  for (let index = 0; index < 20; index++) await t.flush();
};

const signIn = async (t: Setup) => {
  t.app.globalLogic.plugins.auth.setNativeAuthSession(makeSession("user-1"));
  await settle(t);
};

/** The cloud save answers never, so the save stays in flight. */
const mockCloudSave = (t: Setup) =>
  vi
    .spyOn(t.app.services.welcomeCloud, "saveContentEntity")
    .mockImplementation(() => new Promise<never>(() => undefined));

const openChildPage = (t: Setup) =>
  t.viewModel().handleOpenWindow({
    nativeEvent: { targetUrl: ARTICLE_URL },
  } as unknown as WebViewOpenWindowEvent);

/** What the sidebar view sends when the user saves the page in the child view. */
const sendSidebarSave = (t: Setup, requestId: string) => {
  const sidebarUrl = t.viewModel().sidebarViewUrl;
  t.viewModel().handleSidebarWebViewLoadStart({
    nativeEvent: { url: sidebarUrl },
  } as unknown as WebViewNavigationEvent);
  t.viewModel().handleSidebarWebViewMessage(
    webViewMessage(sidebarUrl, {
      type: MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
      requestId,
      url: ARTICLE_URL,
    }),
  );
};

describe("WelcomeScreenLogic failed save actions", () => {
  let t: Setup;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await t.logic.cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** A save failure on screen: the sidebar save of a signed-out user fails. */
  const showSignedOutFailure = async () => {
    openChildPage(t);
    sendSidebarSave(t, "old");
    await settle(t);
    expect(t.logic.state.saveUrlRequestFailureState).toEqual(
      expect.objectContaining({ requestId: "old", url: ARTICLE_URL }),
    );
  };

  it("retry does nothing without a failure", async () => {
    t = await setup();
    const cloudSave = mockCloudSave(t);
    await signIn(t);
    const initialState = { ...t.logic.state };

    t.viewModel().retryFailedSaveUrlRequest();
    await settle(t);

    expect(cloudSave).not.toHaveBeenCalled();
    expect(t.logic.state).toEqual(initialState);
  });

  it("retry restarts the failed save through the queue", async () => {
    t = await setup();
    const cloudSave = mockCloudSave(t);
    await showSignedOutFailure();
    await signIn(t);

    t.viewModel().retryFailedSaveUrlRequest();
    await settle(t);

    expect(t.logic.state.saveUrlRequestFailureState).toBeNull();
    expect(t.logic.state.nativeShareSavePageLoadingState).toBe("saved");
    expect(cloudSave).toHaveBeenCalledTimes(1);
    expect(cloudSave).toHaveBeenCalledWith(
      expect.objectContaining({ url: ARTICLE_URL, timeoutMs: 30_000 }),
    );
    expect(t.logic.state.linkSaveQueue.items).toEqual([
      expect.objectContaining({ url: ARTICLE_URL, status: "sending" }),
    ]);
  });

  /** A retry saved the link and the page tools of its page are ready. */
  const retryWithPageTools = async () => {
    t = await setup();
    mockCloudSave(t);
    await showSignedOutFailure();
    await signIn(t);
    t.viewModel().retryFailedSaveUrlRequest();
    await settle(t);
    t.viewModel().handleChildWebViewMessage(
      webViewMessage(ARTICLE_URL, {
        type: MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
      }),
    );
    expect(t.logic.state.sharedSavePage).toBeNull();
  };

  it("hides the saved overlay a moment after the page tools are ready", async () => {
    await retryWithPageTools();
    await vi.advanceTimersByTimeAsync(2_399);
    expect(t.logic.state.nativeShareSavePageLoadingState).toBe("saved");
    await vi.advanceTimersByTimeAsync(1);
    expect(t.logic.state.nativeShareSavePageLoadingState).toBeNull();
  });

  it("does not hide the saved overlay after cleanup", async () => {
    await retryWithPageTools();
    await t.logic.cleanup();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.logic.state.nativeShareSavePageLoadingState).toBe("saved");
  });

  it("retry keeps the failure when nobody is signed in", async () => {
    t = await setup();
    const cloudSave = mockCloudSave(t);
    await showSignedOutFailure();
    const stateWithFailure = { ...t.logic.state };

    t.viewModel().retryFailedSaveUrlRequest();
    await settle(t);

    expect(t.logic.state).toEqual(stateWithFailure);
    expect(cloudSave).not.toHaveBeenCalled();
  });

  it("top-up does nothing without a failure", async () => {
    t = await setup();
    const syncUser = vi.spyOn(t.app.services.revenuecat, "syncUser");
    const present = vi.spyOn(t.app.services.revenuecat, "presentUpgradeOffer");
    const initialState = { ...t.logic.state };

    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);

    expect(syncUser).not.toHaveBeenCalled();
    expect(present).not.toHaveBeenCalled();
    expect(t.logic.state).toEqual(initialState);
  });

  it("top-up syncs the user, shows the offer and retries the save after a purchase", async () => {
    t = await setup();
    const cloudSave = vi
      .spyOn(t.app.services.welcomeCloud, "saveContentEntity")
      .mockRejectedValueOnce(
        Object.assign(new Error("No credits"), { errorCode: NO_CREDITS_CODE }),
      )
      .mockImplementation(() => new Promise<never>(() => undefined));
    const syncUser = vi.spyOn(t.app.services.revenuecat, "syncUser");
    const present = vi
      .spyOn(t.app.services.revenuecat, "presentUpgradeOffer")
      .mockImplementation(async ({ requestId, source }) => ({
        requestId,
        source,
        status: "purchased",
      }));
    await signIn(t);
    openChildPage(t);
    sendSidebarSave(t, "old");
    await settle(t);
    expect(t.viewModel().isOutOfCreditsSaveFailure).toBe(true);

    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);

    expect(syncUser).toHaveBeenCalledWith("user-1");
    expect(present).toHaveBeenCalledWith({
      requestId: expect.stringContaining("mobile-save-url-top-up:"),
      source: "mobile-save-url-out-of-credits",
    });
    expect(t.logic.state.openSaveUrlTopUpState).toBe("success");
    expect(t.logic.state.saveUrlRequestFailureState).toBeNull();
    expect(cloudSave).toHaveBeenCalledTimes(2);
  });

  it("top-up does not retry after a cancelled offer and reports an offer error", async () => {
    t = await setup();
    const cloudSave = mockCloudSave(t);
    const captureError = vi.spyOn(t.app.services.errorHandling, "captureError");
    const present = vi.spyOn(t.app.services.revenuecat, "presentUpgradeOffer");
    await showSignedOutFailure();
    captureError.mockClear();

    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);
    expect(cloudSave).not.toHaveBeenCalled();
    expect(t.logic.state.openSaveUrlTopUpState).toBe("success");

    present.mockImplementation(async ({ requestId, source }) => ({
      requestId,
      source,
      status: "error",
      error: "Store unavailable",
    }));
    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);

    expect(t.logic.state.openSaveUrlTopUpState).toBe("error");
    expect(t.logic.state.openSaveUrlTopUpError).toBe("Store unavailable");
    expect(captureError).toHaveBeenCalledWith(
      new Error("Store unavailable"),
      expect.objectContaining({ errorClass: "yellow" }),
    );
    expect(cloudSave).not.toHaveBeenCalled();
  });

  it("support opens the help page with the theme and no token", async () => {
    t = await setup();
    const openUrl = vi
      .spyOn(t.app.services.nativeLinking, "openUrl")
      .mockResolvedValue(undefined);

    t.viewModel().handleSaveFeedbackOpenSupport();
    await settle(t);

    expect(openUrl).toHaveBeenCalledTimes(1);
    const helpUrl = new URL(openUrl.mock.calls[0]![0]);
    expect(helpUrl.searchParams.get("theme")).toBe("light");
    expect(helpUrl.searchParams.has("jwt")).toBe(false);
    expect(t.logic.state.openSaveUrlSupportState).toBe("success");
  });

  it("support reports a failed link and skips the link after cleanup", async () => {
    t = await setup();
    const captureError = vi.spyOn(t.app.services.errorHandling, "captureError");
    const openUrl = vi
      .spyOn(t.app.services.nativeLinking, "openUrl")
      .mockRejectedValue(new Error("No browser"));
    t.viewModel().handleSaveFeedbackOpenSupport();
    await settle(t);

    expect(t.logic.state.openSaveUrlSupportState).toBe("error");
    expect(t.logic.state.openSaveUrlSupportError).toBe("No browser");
    expect(captureError).toHaveBeenCalledWith(
      new Error("No browser"),
      expect.objectContaining({
        context: "Failed to open mobile save URL support link",
      }),
    );

    openUrl.mockClear();
    t.viewModel().handleSaveFeedbackOpenSupport();
    await t.logic.cleanup();
    await settle(t);
    expect(openUrl).not.toHaveBeenCalled();
  });
});
