import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebViewNavigation } from "react-native-webview";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE } from "@app/common/features/entitlements/utils/mobile-upgrade-bridge";
import { MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE } from "@app/common/features/entitlements/utils/mobile-restore-purchase-bridge";
import { MOBILE_SHARE_REQUEST_MESSAGE_TYPE } from "@app/common/features/mobile-share/utils/mobile-share-bridge";
import { MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE } from "@app/common/features/self-hosting/utils/mobile-instance-bridge";
import {
  buildMobileRestorePurchaseResultDispatchScript,
  buildMobileSelectInstanceResultDispatchScript,
  buildMobileShareResultDispatchScript,
  buildMobileUpgradeResultDispatchScript,
} from "../utils/native-dispatch-scripts";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

type Setup = Awaited<ReturnType<typeof setupWelcomeScreenTest>>;

const ORIGIN = "http://127.0.0.1:3000";
const DASHBOARD = `${ORIGIN}/dashboard`;
const AUTH = `${ORIGIN}/auth`;
const base64Url = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const session: AuthSessionPayload = {
  accessToken: `${base64Url({ alg: "none" })}.${base64Url({
    sub: "user-1",
    iss: "http://127.0.0.1:54321/auth/v1",
  })}.sig`,
  refreshToken: "refresh-1",
  expiresAt: null,
  tokenType: null,
  providerToken: null,
  providerRefreshToken: null,
};

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const navigate = (t: Setup, url: string, canGoBack = false) => {
  t.viewModel().handleNavigationStateChange({
    url,
    canGoBack,
    canGoForward: false,
  } as unknown as WebViewNavigation);
};

const send = (t: Setup, data: object, frameUrl = DASHBOARD) => {
  t.viewModel().handleWebViewMessage(webViewMessage(frameUrl, data));
};

const setup = async () => {
  const t = await setupWelcomeScreenTest();
  navigate(t, DASHBOARD);
  return t;
};

const upgradeRequest = {
  type: MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE,
  requestId: "req-1",
  source: "settings",
};
const restoreRequest = {
  type: MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE,
  requestId: "req-2",
  source: "settings",
};
const shareRequest = {
  type: MOBILE_SHARE_REQUEST_MESSAGE_TYPE,
  requestId: "req-3",
  source: "page",
  title: "Title",
  text: "Text",
  url: "https://example.com/shared",
};
const selectRequest = {
  type: MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE,
  requestId: "req-4",
  origin: "https://self.example.com",
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("WelcomeScreenLogic upgrade request", () => {
  it("syncs the session user, presents the offer and reports the result", async () => {
    const t = await setup();
    t.app.globalLogic.plugins.auth.setNativeAuthSession(session);
    const order: string[] = [];
    vi.spyOn(t.app.services.revenuecat, "syncUser").mockImplementation(
      async (userId) => {
        order.push(`sync:${userId}`);
      },
    );
    const present = vi
      .spyOn(t.app.services.revenuecat, "presentUpgradeOffer")
      .mockImplementation(async ({ requestId, source }) => {
        order.push("present");
        return { requestId, source, status: "purchased" };
      });

    send(t, upgradeRequest);
    await t.flush();

    expect(order).toEqual(["sync:user-1", "present"]);
    expect(present).toHaveBeenCalledWith({
      requestId: "req-1",
      source: "settings",
    });
    expect(t.scriptsFor("main")).toEqual([
      buildMobileUpgradeResultDispatchScript({
        requestId: "req-1",
        source: "settings",
        status: "purchased",
      }),
    ]);
    await t.logic.cleanup();
  });

  it("reports an error without a signed-in user and does not present the offer", async () => {
    const t = await setup();
    const present = vi.spyOn(t.app.services.revenuecat, "presentUpgradeOffer");

    send(t, upgradeRequest);
    await t.flush();

    expect(present).not.toHaveBeenCalled();
    expect(t.scriptsFor("main")).toEqual([
      buildMobileUpgradeResultDispatchScript({
        requestId: "req-1",
        source: "settings",
        status: "error",
        error: "Cannot open upgrade flow without an authenticated user",
      }),
    ]);
    await t.logic.cleanup();
  });

  it("reports an error when presenting the offer fails", async () => {
    const t = await setup();
    t.app.globalLogic.plugins.auth.setNativeAuthSession(session);
    vi.spyOn(
      t.app.services.revenuecat,
      "presentUpgradeOffer",
    ).mockRejectedValue(new Error("store down"));

    send(t, upgradeRequest);
    await t.flush();

    expect(t.scriptsFor("main")).toEqual([
      buildMobileUpgradeResultDispatchScript({
        requestId: "req-1",
        source: "settings",
        status: "error",
        error: "store down",
      }),
    ]);
    await t.logic.cleanup();
  });

  it("does not present the offer when cleanup runs during the user sync", async () => {
    const t = await setup();
    t.app.globalLogic.plugins.auth.setNativeAuthSession(session);
    const sync = deferred<void>();
    vi.spyOn(t.app.services.revenuecat, "syncUser").mockReturnValue(
      sync.promise,
    );
    const present = vi.spyOn(t.app.services.revenuecat, "presentUpgradeOffer");

    send(t, upgradeRequest);
    await t.logic.cleanup();
    sync.resolve();
    await t.flush();

    expect(present).not.toHaveBeenCalled();
    expect(t.scriptsFor("main")).toEqual([]);
  });

  it("does not report the result when cleanup runs during the offer", async () => {
    const t = await setup();
    t.app.globalLogic.plugins.auth.setNativeAuthSession(session);
    const offer = deferred<{
      requestId: string;
      source: string;
      status: "purchased";
    }>();
    const present = vi
      .spyOn(t.app.services.revenuecat, "presentUpgradeOffer")
      .mockReturnValue(offer.promise);

    send(t, upgradeRequest);
    await t.flush();
    expect(present).toHaveBeenCalledTimes(1);
    await t.logic.cleanup();
    offer.resolve({
      requestId: "req-1",
      source: "settings",
      status: "purchased",
    });
    await t.flush();

    expect(t.scriptsFor("main")).toEqual([]);
  });
});

describe("WelcomeScreenLogic restore purchase request", () => {
  it("restores purchases on iOS and reports the outcome", async () => {
    const t = await setup();
    const restore = vi
      .spyOn(t.app.services.revenuecat, "restorePurchases")
      .mockImplementation(async ({ requestId, source }) => ({
        requestId,
        source,
        outcome: "transferred",
      }));

    send(t, restoreRequest);
    await t.flush();

    expect(restore).toHaveBeenCalledWith({
      requestId: "req-2",
      source: "settings",
    });
    expect(t.scriptsFor("main")).toEqual([
      buildMobileRestorePurchaseResultDispatchScript({
        requestId: "req-2",
        source: "settings",
        outcome: "transferred",
      }),
    ]);
    await t.logic.cleanup();
  });

  it("reports an error on Android without calling the store", async () => {
    const t = await setup();
    Object.assign(t.app.services.nativeRuntime, { platform: "android" });
    const restore = vi.spyOn(t.app.services.revenuecat, "restorePurchases");

    send(t, restoreRequest);
    await t.flush();

    expect(restore).not.toHaveBeenCalled();
    expect(t.scriptsFor("main")).toEqual([
      buildMobileRestorePurchaseResultDispatchScript({
        requestId: "req-2",
        source: "settings",
        outcome: "error",
        error: "Restore purchase is only available on iOS",
      }),
    ]);
    await t.logic.cleanup();
  });

  it("reports an error when the restore fails", async () => {
    const t = await setup();
    vi.spyOn(t.app.services.revenuecat, "restorePurchases").mockRejectedValue(
      new Error("no network"),
    );

    send(t, restoreRequest);
    await t.flush();

    expect(t.scriptsFor("main")).toEqual([
      buildMobileRestorePurchaseResultDispatchScript({
        requestId: "req-2",
        source: "settings",
        outcome: "error",
        error: "no network",
      }),
    ]);
    await t.logic.cleanup();
  });

  it("does not report the result when cleanup runs during the restore", async () => {
    const t = await setup();
    const restore = deferred<{
      requestId: string;
      source: string;
      outcome: "transferred";
    }>();
    vi.spyOn(t.app.services.revenuecat, "restorePurchases").mockReturnValue(
      restore.promise,
    );

    send(t, restoreRequest);
    await t.logic.cleanup();
    restore.resolve({
      requestId: "req-2",
      source: "settings",
      outcome: "transferred",
    });
    await t.flush();

    expect(t.scriptsFor("main")).toEqual([]);
  });
});

describe("WelcomeScreenLogic share request", () => {
  it("shares the content and reports the status", async () => {
    const t = await setup();
    const share = vi
      .spyOn(t.app.services.nativeShare, "share")
      .mockResolvedValue({ status: "shared", activityType: "com.app.mail" });

    send(t, shareRequest);
    await t.flush();

    expect(share).toHaveBeenCalledWith({
      requestId: "req-3",
      source: "page",
      title: "Title",
      text: "Text",
      url: "https://example.com/shared",
    });
    expect(t.scriptsFor("main")).toEqual([
      buildMobileShareResultDispatchScript({
        requestId: "req-3",
        source: "page",
        status: "shared",
        activityType: "com.app.mail",
      }),
    ]);
    await t.logic.cleanup();
  });

  it("reports an error when sharing fails", async () => {
    const t = await setup();
    vi.spyOn(t.app.services.nativeShare, "share").mockRejectedValue(
      new Error("share sheet failed"),
    );

    send(t, shareRequest);
    await t.flush();

    expect(t.scriptsFor("main")).toEqual([
      buildMobileShareResultDispatchScript({
        requestId: "req-3",
        source: "page",
        status: "error",
        error: "share sheet failed",
      }),
    ]);
    await t.logic.cleanup();
  });

  it("does not report the result when cleanup runs during the share", async () => {
    const t = await setup();
    const pending = deferred<{ status: "shared" }>();
    vi.spyOn(t.app.services.nativeShare, "share").mockReturnValue(
      pending.promise,
    );

    send(t, shareRequest);
    await t.logic.cleanup();
    pending.resolve({ status: "shared" });
    await t.flush();

    expect(t.scriptsFor("main")).toEqual([]);
  });

  it("does not report a failure when cleanup runs during the share", async () => {
    const t = await setup();
    const pending = deferred<{ status: "shared" }>();
    vi.spyOn(t.app.services.nativeShare, "share").mockReturnValue(
      pending.promise,
    );

    send(t, shareRequest);
    await t.logic.cleanup();
    pending.reject(new Error("late failure"));
    await t.flush();

    expect(t.scriptsFor("main")).toEqual([]);
  });
});

const withInstance = async (
  selectInstance: (origin: string | null) => Promise<void>,
) => {
  const t = await setup();
  Object.assign(t.app.background, {
    mobileInstance: {
      getInstance: () => ({
        defaultOrigin: "https://default.example.com",
        selectedOrigin: null,
      }),
      selectInstance,
    },
  });
  return t;
};

const failureScript = (requestId: string, error: string) =>
  buildMobileSelectInstanceResultDispatchScript({ requestId, error }, ORIGIN);

describe("WelcomeScreenLogic instance selection request", () => {
  it("selects the normalized origin from the auth route and sends no script", async () => {
    const selectInstance = vi.fn(async (_origin: string | null) => undefined);
    const t = await withInstance(selectInstance);
    navigate(t, AUTH);

    send(t, selectRequest, AUTH);
    await t.flush();

    expect(selectInstance.mock.calls).toEqual([["https://self.example.com"]]);
    expect(t.scriptsFor("main")).toEqual([]);
    await t.logic.cleanup();
  });

  it("selects the default deployment for a null origin", async () => {
    const selectInstance = vi.fn(async (_origin: string | null) => undefined);
    const t = await withInstance(selectInstance);
    navigate(t, `${AUTH}/`);

    send(t, { ...selectRequest, origin: null }, `${AUTH}/`);
    await t.flush();

    expect(selectInstance.mock.calls).toEqual([[null]]);
    await t.logic.cleanup();
  });

  it("ignores the request away from the auth route", async () => {
    const selectInstance = vi.fn(async (_origin: string | null) => undefined);
    const t = await withInstance(selectInstance);
    navigate(t, DASHBOARD);

    send(t, selectRequest, DASHBOARD);
    await t.flush();

    expect(selectInstance).not.toHaveBeenCalled();
    expect(t.scriptsFor("main")).toEqual([]);
    await t.logic.cleanup();
  });

  it("ignores the request from another origin", async () => {
    const selectInstance = vi.fn(async (_origin: string | null) => undefined);
    const t = await withInstance(selectInstance);
    navigate(t, AUTH);

    send(t, selectRequest, "https://example.com/auth");
    await t.flush();

    expect(selectInstance).not.toHaveBeenCalled();
    await t.logic.cleanup();
  });

  it("captures the error and reports the failure to the page", async () => {
    const selectInstance = vi.fn(async (_origin: string | null) => {
      throw new Error("unreachable");
    });
    const t = await withInstance(selectInstance);
    navigate(t, AUTH);

    send(t, selectRequest, AUTH);
    await t.flush();

    expect(t.capturedErrors()).toEqual([new Error("unreachable")]);
    expect(t.scriptsFor("main")).toEqual([
      failureScript("req-4", "unreachable"),
    ]);
    await t.logic.cleanup();
  });

  it("rejects a second request while one is in progress, then allows a new one", async () => {
    const pending = deferred<void>();
    const selectInstance = vi.fn((_origin: string | null) => pending.promise);
    const t = await withInstance(selectInstance);
    navigate(t, AUTH);

    send(t, selectRequest, AUTH);
    send(t, { ...selectRequest, requestId: "req-5" }, AUTH);
    await t.flush();

    expect(selectInstance).toHaveBeenCalledTimes(1);
    expect(t.scriptsFor("main")).toEqual([
      failureScript("req-5", "Another server switch is already in progress"),
    ]);

    pending.resolve();
    await t.flush();
    send(t, { ...selectRequest, requestId: "req-6" }, AUTH);
    await t.flush();

    expect(selectInstance).toHaveBeenCalledTimes(2);
    await t.logic.cleanup();
  });

  it("reports that the app cannot switch servers without an instance module", async () => {
    const t = await setup();
    navigate(t, AUTH);

    send(t, selectRequest, AUTH);
    await t.flush();

    expect(t.capturedErrors()).toEqual([
      new Error("This app cannot switch Memex servers"),
    ]);
    expect(t.scriptsFor("main")).toEqual([
      failureScript("req-4", "This app cannot switch Memex servers"),
    ]);
    await t.logic.cleanup();
  });

  it("captures the error but sends no script when cleanup runs during a failing switch", async () => {
    const pending = deferred<void>();
    const selectInstance = vi.fn((_origin: string | null) => pending.promise);
    const t = await withInstance(selectInstance);
    navigate(t, AUTH);

    send(t, selectRequest, AUTH);
    await t.flush();
    await t.logic.cleanup();
    pending.reject(new Error("late failure"));
    await t.flush();

    expect(t.capturedErrors()).toEqual([new Error("late failure")]);
    expect(t.scriptsFor("main")).toEqual([]);
  });
});

describe("WelcomeScreenLogic return to default instance", () => {
  it("selects the default deployment and records success", async () => {
    const selectInstance = vi.fn(async (_origin: string | null) => undefined);
    const t = await withInstance(selectInstance);
    const initialState = { ...t.logic.state };

    await t.viewModel().returnToDefaultInstance();

    expect(selectInstance.mock.calls).toEqual([[null]]);
    expect(t.logic.state).toEqual({
      ...initialState,
      returnToDefaultInstanceState: "success",
    });
    await t.logic.cleanup();
  });

  it("captures the error and records the task error", async () => {
    const selectInstance = vi.fn(async (_origin: string | null) => {
      throw new Error("still unreachable");
    });
    const t = await withInstance(selectInstance);
    const initialState = { ...t.logic.state };

    await t.viewModel().returnToDefaultInstance();

    expect(t.capturedErrors()).toEqual([new Error("still unreachable")]);
    expect(t.logic.state).toEqual({
      ...initialState,
      returnToDefaultInstanceState: "error",
      returnToDefaultInstanceError: "still unreachable",
    });
    await t.logic.cleanup();
  });

  it("records an error without an instance module", async () => {
    const t = await setup();
    const initialState = { ...t.logic.state };

    await t.viewModel().returnToDefaultInstance();

    expect(t.logic.state).toEqual({
      ...initialState,
      returnToDefaultInstanceState: "error",
      returnToDefaultInstanceError: "This app cannot switch Memex servers",
    });
    await t.logic.cleanup();
  });

  it("is running while the switch waits, and a second call does not start another", async () => {
    const pending = deferred<void>();
    const selectInstance = vi.fn((_origin: string | null) => pending.promise);
    const t = await withInstance(selectInstance);

    const first = t.viewModel().returnToDefaultInstance();
    const second = t.viewModel().returnToDefaultInstance();
    await t.flush();

    expect(t.logic.state.returnToDefaultInstanceState).toBe("running");
    expect(selectInstance).toHaveBeenCalledTimes(1);
    pending.resolve();
    await Promise.all([first, second]);
    expect(t.logic.state.returnToDefaultInstanceState).toBe("success");
    await t.logic.cleanup();
  });

  it("records nothing when cleanup runs during the switch", async () => {
    const pending = deferred<void>();
    const selectInstance = vi.fn((_origin: string | null) => pending.promise);
    const t = await withInstance(selectInstance);

    const task = t.viewModel().returnToDefaultInstance();
    await t.flush();
    await t.logic.cleanup();
    pending.reject(new Error("late failure"));
    await task;

    expect(t.capturedErrors()).toEqual([new Error("late failure")]);
    expect(t.logic.state.returnToDefaultInstanceError).toBeNull();
    expect(t.logic.state.returnToDefaultInstanceState).not.toBe("error");
  });
});
