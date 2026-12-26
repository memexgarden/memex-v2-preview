import type {
  WebViewNavigationEvent,
  WebViewOpenWindowEvent,
} from "react-native-webview/lib/WebViewTypes";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { MobileUpgradeBridgeResult } from "@app/common/features/entitlements/types";
import { MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE } from "@app/common/features/mobile-browser/types";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

const API_ORIGIN = "http://127.0.0.1:54321";
const ARTICLE_URL = "https://example.com/article";
const OTHER_URL = "https://example.com/other";
const NO_CREDITS_CODE = "SAVE_CONTENT_INSUFFICIENT_CREDITS";

const base64Url = (value: object) =>
  btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const makeSession = (
  userId: string,
  refreshToken = `refresh-${userId}`,
): AuthSessionPayload => ({
  accessToken: `${base64Url({ alg: "HS256" })}.${base64Url({ sub: userId, iss: `${API_ORIGIN}/api/v1/auth` })}.sig`,
  refreshToken,
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
});

type Setup = Awaited<ReturnType<typeof setupWelcomeScreenTest>>;

const settle = async (t: Setup) => {
  for (let index = 0; index < 20; index++) await t.flush();
};

const signIn = async (t: Setup, userId: string, refreshToken?: string) => {
  t.app.globalLogic.plugins.auth.setNativeAuthSession(
    makeSession(userId, refreshToken),
  );
  await settle(t);
};

const openChildPage = (t: Setup, url = ARTICLE_URL) =>
  t.viewModel().handleOpenWindow({
    nativeEvent: { targetUrl: url },
  } as unknown as WebViewOpenWindowEvent);

const sendSidebarSave = (t: Setup, requestId: string, url = ARTICLE_URL) => {
  const sidebarUrl = t.viewModel().sidebarViewUrl;
  t.viewModel().handleSidebarWebViewLoadStart({
    nativeEvent: { url: sidebarUrl },
  } as unknown as WebViewNavigationEvent);
  t.viewModel().handleSidebarWebViewMessage(
    webViewMessage(sidebarUrl, {
      type: MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
      requestId,
      url,
    }),
  );
};

describe("save-url-failure-actions stale top-up revalidation", () => {
  let t: Setup;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await t.logic.cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const setupOutOfCreditsFailure = async (userId = "user-1") => {
    t = await setupWelcomeScreenTest();
    await t.flush();
    const cloudSave = vi
      .spyOn(t.app.services.welcomeCloud, "saveContentEntity")
      .mockRejectedValueOnce(
        Object.assign(new Error("No credits"), { errorCode: NO_CREDITS_CODE }),
      )
      .mockImplementation(() => new Promise<never>(() => undefined));
    const enqueue = vi.spyOn(t.app.background.linkSaveQueue, "enqueue");
    await signIn(t, userId);
    openChildPage(t, ARTICLE_URL);
    sendSidebarSave(t, "fail-1", ARTICLE_URL);
    await settle(t);
    expect(t.logic.state.saveUrlRequestFailureState).toEqual(
      expect.objectContaining({
        requestId: "fail-1",
        url: ARTICLE_URL,
        errorCode: NO_CREDITS_CODE,
      }),
    );
    return { cloudSave, enqueue };
  };

  it("does not enqueue the original failed URL when a delayed top-up purchase resolves after teardown", async () => {
    const { cloudSave, enqueue } = await setupOutOfCreditsFailure("user-1");
    const offer = Promise.withResolvers<MobileUpgradeBridgeResult>();
    let offerRequestId = "";
    let offerSource = "";
    vi.spyOn(
      t.app.services.revenuecat,
      "presentUpgradeOffer",
    ).mockImplementation(({ requestId, source }) => {
      offerRequestId = requestId;
      offerSource = source;
      return offer.promise;
    });

    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);
    await t.logic.cleanup();

    offer.resolve({
      requestId: offerRequestId,
      source: offerSource,
      status: "purchased",
    });
    await settle(t);

    expect(enqueue).not.toHaveBeenCalled();
    expect(cloudSave).toHaveBeenCalledTimes(1);
  });

  it("does not enqueue the original failed URL for a replacement account after a delayed top-up restore", async () => {
    const { cloudSave, enqueue } = await setupOutOfCreditsFailure("user-1");
    const offer = Promise.withResolvers<MobileUpgradeBridgeResult>();
    let offerRequestId = "";
    let offerSource = "";
    vi.spyOn(
      t.app.services.revenuecat,
      "presentUpgradeOffer",
    ).mockImplementation(({ requestId, source }) => {
      offerRequestId = requestId;
      offerSource = source;
      return offer.promise;
    });

    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);
    await signIn(t, "user-2");

    offer.resolve({
      requestId: offerRequestId,
      source: offerSource,
      status: "restored",
    });
    await settle(t);

    expect(enqueue).not.toHaveBeenCalled();
    expect(cloudSave).toHaveBeenCalledTimes(1);
  });

  it("does not enqueue the original failed URL or clear a current unrelated failure after a delayed top-up purchase", async () => {
    const { cloudSave, enqueue } = await setupOutOfCreditsFailure("user-1");
    const offer = Promise.withResolvers<MobileUpgradeBridgeResult>();
    let offerRequestId = "";
    let offerSource = "";
    vi.spyOn(
      t.app.services.revenuecat,
      "presentUpgradeOffer",
    ).mockImplementation(({ requestId, source }) => {
      offerRequestId = requestId;
      offerSource = source;
      return offer.promise;
    });

    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);

    cloudSave.mockRejectedValueOnce(new Error("Unrelated save failed"));
    sendSidebarSave(t, "fail-2", OTHER_URL);
    await settle(t);
    expect(t.logic.state.saveUrlRequestFailureState).toEqual(
      expect.objectContaining({
        requestId: "fail-2",
        url: OTHER_URL,
      }),
    );

    offer.resolve({
      requestId: offerRequestId,
      source: offerSource,
      status: "purchased",
    });
    await settle(t);

    expect(enqueue).not.toHaveBeenCalled();
    expect(t.logic.state.saveUrlRequestFailureState).toEqual(
      expect.objectContaining({
        requestId: "fail-2",
        url: OTHER_URL,
      }),
    );
  });

  it("does not present the upgrade offer when the account changes while syncUser is waiting", async () => {
    const { enqueue } = await setupOutOfCreditsFailure("user-1");
    const sync = Promise.withResolvers<void>();
    vi.spyOn(t.app.services.revenuecat, "syncUser").mockImplementationOnce(
      () => sync.promise,
    );
    const present = vi.spyOn(t.app.services.revenuecat, "presentUpgradeOffer");

    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);
    await signIn(t, "user-2");

    sync.resolve(undefined);
    await settle(t);

    expect(present).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("preserves legitimate retry after a delayed restore when the same account refreshes its session", async () => {
    const { cloudSave, enqueue } = await setupOutOfCreditsFailure("user-1");
    const offer = Promise.withResolvers<MobileUpgradeBridgeResult>();
    let offerRequestId = "";
    let offerSource = "";
    vi.spyOn(
      t.app.services.revenuecat,
      "presentUpgradeOffer",
    ).mockImplementation(({ requestId, source }) => {
      offerRequestId = requestId;
      offerSource = source;
      return offer.promise;
    });

    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);
    await signIn(t, "user-1", "refresh-user-1-next");

    offer.resolve({
      requestId: offerRequestId,
      source: offerSource,
      status: "restored",
    });
    await settle(t);

    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ url: ARTICLE_URL }),
    );
    expect(cloudSave).toHaveBeenCalledTimes(2);
    expect(t.logic.state.saveUrlRequestFailureState).toBeNull();
  });

  it("preserves already accepted enqueue work across teardown", async () => {
    const { cloudSave, enqueue } = await setupOutOfCreditsFailure("user-1");
    const readQueue = () =>
      t.app.storage.asyncStorage.getItem("memex:mobile-link-save-queue:v2");
    const offer = Promise.withResolvers<MobileUpgradeBridgeResult>();
    let offerRequestId = "";
    let offerSource = "";
    vi.spyOn(
      t.app.services.revenuecat,
      "presentUpgradeOffer",
    ).mockImplementation(({ requestId, source }) => {
      offerRequestId = requestId;
      offerSource = source;
      return offer.promise;
    });

    const acceptedSave = Promise.withResolvers<{
      ok: true;
      processingRequestId: string;
    }>();
    cloudSave.mockImplementationOnce(() => acceptedSave.promise);

    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);
    expect(await readQueue()).toBeNull();

    offer.resolve({
      requestId: offerRequestId,
      source: offerSource,
      status: "purchased",
    });
    await settle(t);
    expect(enqueue).toHaveBeenCalledTimes(1);
    const requestId = enqueue.mock.calls[0]?.[0].id;
    expect(requestId).toEqual(expect.any(String));
    expect(cloudSave).toHaveBeenCalledTimes(2);
    expect(t.app.background.linkSaveQueue.getSnapshot().items).toEqual([
      expect.objectContaining({
        id: requestId,
        url: ARTICLE_URL,
        status: "sending",
      }),
    ]);
    const persisted = await readQueue();
    if (persisted === null) {
      throw new Error("Missing accepted top-up retry in storage");
    }
    expect(JSON.parse(persisted)).toEqual([
      {
        id: requestId,
        url: ARTICLE_URL,
        userId: "user-1",
        apiUrl: t.app.services.nativeRuntime.getNativeMobileApiUrl(),
        createdAt: expect.any(Number),
        status: "sending",
      },
    ]);

    await t.logic.cleanup();
    expect(await readQueue()).toBe(persisted);
    acceptedSave.resolve({
      ok: true,
      processingRequestId: "proc-1",
    });
    await settle(t);

    expect(t.app.background.linkSaveQueue.getSnapshot().items).toEqual([]);
    expect(await readQueue()).toBe("[]");
  });

  it("reports a rejected support link after the browser request outlives the screen", async () => {
    t = await setupWelcomeScreenTest();
    const link = Promise.withResolvers<void>();
    const open = vi
      .spyOn(t.app.services.nativeLinking, "openUrl")
      .mockReturnValueOnce(link.promise);
    const capture = vi.spyOn(t.app.services.errorHandling, "captureError");
    t.viewModel().handleSaveFeedbackOpenSupport();
    await settle(t);
    expect(open).toHaveBeenCalledOnce();
    await t.logic.cleanup();
    const error = new Error("No browser");
    link.reject(error);
    await settle(t);
    expect(capture).toHaveBeenCalledWith(error, {
      context: "Failed to open mobile save URL support link",
      errorClass: "yellow",
    });
  });

  it("reports an offer rejection after teardown", async () => {
    await setupOutOfCreditsFailure();
    const offer = Promise.withResolvers<MobileUpgradeBridgeResult>();
    const present = vi
      .spyOn(t.app.services.revenuecat, "presentUpgradeOffer")
      .mockReturnValueOnce(offer.promise);
    const capture = vi.spyOn(t.app.services.errorHandling, "captureError");
    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);
    expect(present).toHaveBeenCalledOnce();
    await t.logic.cleanup();
    const error = new Error("Store disconnected");
    offer.reject(error);
    await settle(t);
    expect(capture).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ errorClass: "yellow" }),
    );
  });

  it("preserves operational error reporting when the offer fails", async () => {
    await setupOutOfCreditsFailure("user-1");
    const captureError = vi.spyOn(t.app.services.errorHandling, "captureError");
    captureError.mockClear();
    vi.spyOn(
      t.app.services.revenuecat,
      "presentUpgradeOffer",
    ).mockImplementation(async ({ requestId, source }) => ({
      requestId,
      source,
      status: "error",
      error: "Store unavailable",
    }));

    t.viewModel().handleSaveFeedbackTopUpCredits();
    await settle(t);

    expect(captureError).toHaveBeenCalledWith(
      new Error("Store unavailable"),
      expect.objectContaining({
        context:
          "Failed to open RevenueCat offer from mobile save URL credit blocker",
        errorClass: "yellow",
      }),
    );
  });
});
