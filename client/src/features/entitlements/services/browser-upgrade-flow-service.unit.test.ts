// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE,
  MOBILE_UPGRADE_RESULT_EVENT_TYPE,
} from "../types";
import {
  answerFromPhoneApp,
  openInPhoneApp,
} from "../utils/test-phone-app-bridge";
import { BrowserUpgradeFlowService } from "./browser-upgrade-flow-service";

const PURCHASE = {
  source: "action-gate",
  requestId: "purchase-1",
  userId: "user-1",
};
const service = new BrowserUpgradeFlowService({
  isMobileAppWebView: () => true,
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a purchase in the phone app", () => {
  it("sends the request one time and returns only its own answer", async () => {
    const app = openInPhoneApp(MOBILE_UPGRADE_RESULT_EVENT_TYPE);

    const purchase = service.requestUpgradeFlow(PURCHASE);
    await vi.waitFor(() => expect(app.messages).toHaveLength(1));
    expect(app.messages).toEqual([
      { type: MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE, ...PURCHASE },
    ]);

    const answer = { requestId: "purchase-1", source: "action-gate" };
    answerFromPhoneApp(MOBILE_UPGRADE_RESULT_EVENT_TYPE, {
      ...answer,
      requestId: "purchase-0",
      status: "purchased",
    });
    answerFromPhoneApp(MOBILE_UPGRADE_RESULT_EVENT_TYPE, {
      ...answer,
      status: "cancelled",
    });

    await expect(purchase).resolves.toEqual({ ...answer, status: "cancelled" });
    expect(app.messages).toHaveLength(1);
    expect(app.listenerCount()).toBe(0);
  });

  it("stops the wait and its listener when the owner stops", async () => {
    const app = openInPhoneApp(MOBILE_UPGRADE_RESULT_EVENT_TYPE);
    const owner = new AbortController();

    const purchase = service.requestUpgradeFlow({
      ...PURCHASE,
      signal: owner.signal,
    });
    await vi.waitFor(() => expect(app.messages).toHaveLength(1));
    expect(app.listenerCount()).toBe(1);
    owner.abort();

    await expect(purchase).rejects.toThrow();
    expect(app.listenerCount()).toBe(0);
  });

  it("reports that the app cannot be reached", async () => {
    const app = openInPhoneApp(MOBILE_UPGRADE_RESULT_EVENT_TYPE, {
      hasBridge: false,
    });
    vi.useFakeTimers();

    const purchase = service.requestUpgradeFlow(PURCHASE);
    await vi.advanceTimersByTimeAsync(2_500);

    await expect(purchase).resolves.toEqual({
      requestId: "purchase-1",
      source: "action-gate",
      status: "error",
      error: "Mobile app bridge unavailable",
    });
    expect(app.listenerCount()).toBe(0);
  });
});
