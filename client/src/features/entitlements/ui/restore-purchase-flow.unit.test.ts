// @vitest-environment happy-dom
import type { HostEnvironment } from "@app/common/features/ui-environment/utils/host-environment";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  answerFromPhoneApp,
  openInPhoneApp,
} from "../utils/test-phone-app-bridge";
import {
  MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE,
  MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
} from "./mobile-restore-purchase-bridge";
import { requestRestorePurchaseFlow } from "./restore-purchase-flow";

/** The host environment that the mobile app gives to its web view. */
const MOBILE_APP: HostEnvironment = {
  presentation: "touch",
  deviceType: "phone",
  capabilities: {
    nativeShell: true,
    nativeOAuth: true,
    nativePurchases: true,
    nativeRestorePurchases: true,
    nativeShare: true,
    nativeBrowser: true,
  },
};
const RESTORE = { source: "settings", requestId: "restore-1" };

function openApp(options?: { hasBridge?: boolean }) {
  vi.stubGlobal("__memexHostEnvironment", MOBILE_APP);
  return openInPhoneApp(MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE, options);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("a purchase restore in the phone app", () => {
  it("sends the request one time and returns only its own answer", async () => {
    const app = openApp();

    const restore = requestRestorePurchaseFlow(RESTORE);
    await vi.waitFor(() => expect(app.messages).toHaveLength(1));
    expect(app.messages).toEqual([
      { type: MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE, ...RESTORE },
    ]);

    const answer = { ...RESTORE, outcome: "up_to_date" };
    answerFromPhoneApp(MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE, {
      ...answer,
      requestId: "restore-0",
      outcome: "error",
    });
    answerFromPhoneApp(MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE, answer);

    await expect(restore).resolves.toEqual(answer);
    expect(app.messages).toHaveLength(1);
    expect(app.listenerCount()).toBe(0);
  });

  it("reports that the app cannot be reached", async () => {
    const app = openApp({ hasBridge: false });
    vi.useFakeTimers();

    const restore = requestRestorePurchaseFlow(RESTORE);
    await vi.advanceTimersByTimeAsync(2_500);

    await expect(restore).resolves.toEqual({
      ...RESTORE,
      outcome: "error",
      error: "Mobile app bridge unavailable",
    });
    expect(app.listenerCount()).toBe(0);
  });
});
