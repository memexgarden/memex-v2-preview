import type {
  WebViewNavigationEvent,
  WebViewOpenWindowEvent,
} from "react-native-webview/lib/WebViewTypes";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
  MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  emptyShareIntent,
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

const API_ORIGIN = "http://127.0.0.1:54321";
const ARTICLE_URL = "https://example.com/article";
const TIMEOUT_MESSAGE = "Saving this shared URL timed out.";
const SEND_TIMEOUT_MS = 20_000;
const PILL_FALLBACK_MS = 8_000;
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

const receipt = { ok: true as const, processingRequestId: "proc-1" };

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

describe("WelcomeScreenLogic save requests", () => {
  let t: Setup;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await t.logic.cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("request timeouts", () => {
    it("times out a save that never answers and ignores a late answer", async () => {
      t = await setup();
      let answer: (value: typeof receipt) => void = () => undefined;
      const cloudSave = vi
        .spyOn(t.app.services.welcomeCloud, "saveContentEntity")
        .mockImplementation(
          () =>
            new Promise<typeof receipt>((resolve) => {
              answer = resolve;
            }),
        );
      await signIn(t);
      openChildPage(t);
      const childOpened = { ...t.logic.state };

      sendSidebarSave(t, "req-1");

      expect(cloudSave).toHaveBeenCalledWith(
        expect.objectContaining({ url: ARTICLE_URL }),
      );
      expect(t.logic.state).toEqual({
        ...childOpened,
        childWebViewState: {
          ...childOpened.childWebViewState!,
          saveRequestUrl: ARTICLE_URL,
          saveRequestSource: "child-runtime",
        },
      });
      await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS - 1);
      expect(t.scriptsFor("sidebar")).toEqual([]);
      const stateBeforeTimeout = { ...t.logic.state };

      await vi.advanceTimersByTimeAsync(1);

      const [script, ...rest] = t.scriptsFor("sidebar");
      expect(rest).toEqual([]);
      expect(script).toContain(MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE);
      expect(script).toContain("req-1");
      expect(script).toContain(TIMEOUT_MESSAGE);
      expect(t.logic.state).toEqual(stateBeforeTimeout);

      answer(receipt);
      await settle(t);
      expect(t.scriptsFor("sidebar")).toHaveLength(1);
      expect(t.logic.state).toEqual(stateBeforeTimeout);
    });

    it("sending the same request id again restarts its timeout", async () => {
      t = await setup();
      mockCloudSave(t);
      await signIn(t);
      openChildPage(t);
      sendSidebarSave(t, "req-2");
      await vi.advanceTimersByTimeAsync(15_000);
      sendSidebarSave(t, "req-2");
      await vi.advanceTimersByTimeAsync(15_000);
      expect(t.scriptsFor("sidebar")).toEqual([]);

      await vi.advanceTimersByTimeAsync(5_000);

      expect(t.scriptsFor("sidebar")).toHaveLength(1);
    });

    it("cleanup stops pending timeouts", async () => {
      t = await setup();
      mockCloudSave(t);
      await signIn(t);
      openChildPage(t);
      sendSidebarSave(t, "req-3");
      await t.logic.cleanup();
      await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS * 2);

      expect(t.scriptsFor("sidebar")).toEqual([]);
    });

    it("fails the share screen request when the timeout passes", async () => {
      t = await setup({ share: true });
      mockCloudSave(t);
      const captureError = vi.spyOn(
        t.app.services.errorHandling,
        "captureError",
      );
      await signIn(t);
      const requestId = t.logic.state.sharedSavePage?.requestId;
      expect(requestId).toEqual(expect.stringContaining("mobile-save-url:"));
      expect(t.logic.state.nativeShareSavePageLoadingState).toBe("saved");

      // No code in the Logic marks a queued request as sent: it is dead code.
      t.logic.operations.markSaveUrlRequestSent(requestId!);
      await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS);

      expect(t.logic.state.nativeShareSavePageLoadingState).toBeNull();
      expect(t.logic.state.saveUrlRequestFailureState).toEqual({
        requestId,
        url: ARTICLE_URL,
        errorMessage: TIMEOUT_MESSAGE,
        errorCode: undefined,
      });
      expect(captureError).toHaveBeenCalledWith(
        new Error(TIMEOUT_MESSAGE),
        expect.objectContaining({
          context: "Mobile share URL save request failed",
          errorClass: "red",
        }),
      );
    });

    it("drops the timeout of a share request after the share screen closed", async () => {
      t = await setup({ share: true });
      mockCloudSave(t);
      await signIn(t);
      t.logic.operations.markSaveUrlRequestSent(
        t.logic.state.sharedSavePage!.requestId!,
      );
      t.viewModel().returnToDashboardFromSaveOverlay();
      const stateAfterClose = { ...t.logic.state };

      await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS);

      expect(t.logic.state).toEqual(stateAfterClose);
      expect(t.logic.state.saveUrlRequestFailureState).toBeNull();
    });
  });

  describe("failed saves", () => {
    it("reports a rejected save with its error code", async () => {
      t = await setup();
      const captureError = vi.spyOn(
        t.app.services.errorHandling,
        "captureError",
      );
      vi.spyOn(
        t.app.services.welcomeCloud,
        "saveContentEntity",
      ).mockRejectedValue(
        Object.assign(new Error("Out of credits"), {
          errorCode: NO_CREDITS_CODE,
        }),
      );
      await signIn(t);
      openChildPage(t);

      sendSidebarSave(t, "req-4");
      await settle(t);

      expect(t.logic.state.saveUrlRequestFailureState).toEqual({
        requestId: "req-4",
        url: ARTICLE_URL,
        errorMessage: "Out of credits",
        errorCode: NO_CREDITS_CODE,
      });
      expect(t.logic.state.nativeShareSavePageLoadingState).toBeNull();
      expect(t.viewModel().isOutOfCreditsSaveFailure).toBe(true);
      expect(t.scriptsFor("sidebar")[0]).toContain("Out of credits");
      expect(captureError).toHaveBeenCalledWith(
        new Error("Out of credits"),
        expect.objectContaining({
          context: "Mobile share URL save request failed",
          errorClass: "red",
        }),
      );
    });

    it("reports a save without a session and does not call the cloud", async () => {
      t = await setup();
      const cloudSave = mockCloudSave(t);
      openChildPage(t);

      sendSidebarSave(t, "req-5");
      await settle(t);

      expect(t.logic.state.saveUrlRequestFailureState).toEqual({
        requestId: "req-5",
        url: ARTICLE_URL,
        errorMessage: "Sign in required to save this URL.",
        errorCode: undefined,
      });
      expect(t.viewModel().isOutOfCreditsSaveFailure).toBe(false);
      expect(cloudSave).not.toHaveBeenCalled();
    });
  });

  // No code in the Logic shows the pill: these members are dead code.
  describe("save sent pill", () => {
    it("shows the pill, replaces it and dismisses it after the fallback delay", async () => {
      t = await setup();
      const initialState = { ...t.logic.state };
      t.logic.operations.showSaveUrlSentPill(ARTICLE_URL);
      const first = t.logic.state.saveUrlSentPillState;
      expect(first).toEqual({ id: expect.any(String), url: ARTICLE_URL });

      await vi.advanceTimersByTimeAsync(PILL_FALLBACK_MS - 1);
      t.logic.operations.showSaveUrlSentPill("https://example.com/other");
      const second = t.logic.state.saveUrlSentPillState;
      expect(second?.url).toBe("https://example.com/other");
      expect(second?.id).not.toBe(first?.id);

      // The first timer is gone: the second pill stays for its own delay.
      await vi.advanceTimersByTimeAsync(PILL_FALLBACK_MS - 1);
      expect(t.logic.state.saveUrlSentPillState).toEqual(second);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.logic.state).toEqual(initialState);
    });

    it("scheduled dismissal only removes the pill with the same id", async () => {
      t = await setup();
      t.logic.operations.showSaveUrlSentPill(ARTICLE_URL);
      const pill = t.logic.state.saveUrlSentPillState;

      t.logic.operations.scheduleSaveUrlSentPillDismiss("another-id", 100);
      await vi.advanceTimersByTimeAsync(100);
      expect(t.logic.state.saveUrlSentPillState).toEqual(pill);

      t.logic.operations.scheduleSaveUrlSentPillDismiss(pill!.id, 100);
      await vi.advanceTimersByTimeAsync(100);
      expect(t.logic.state.saveUrlSentPillState).toBeNull();
    });

    it("cleanup cancels the dismissal", async () => {
      t = await setup();
      t.logic.operations.showSaveUrlSentPill(ARTICLE_URL);
      const pill = t.logic.state.saveUrlSentPillState;
      await t.logic.cleanup();
      await vi.advanceTimersByTimeAsync(PILL_FALLBACK_MS * 2);

      expect(t.logic.state.saveUrlSentPillState).toEqual(pill);
    });
  });
});
