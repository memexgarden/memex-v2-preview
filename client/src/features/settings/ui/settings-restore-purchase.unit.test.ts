import { expect, it, onTestFinished, vi } from "vitest";
import type { HostEnvironment } from "@app/common/features/ui-environment/utils/host-environment";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE,
  MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
} from "@/features/entitlements/ui/mobile-restore-purchase-bridge";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SettingsLogic } from "./logic";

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
/** Longer than the page waits for the app. */
const NO_ANSWER_MS = 10 * 60_000;

interface RestoreRequest {
  type: string;
  requestId: string;
  source: string;
}

/** The settings page of the first of two accounts, in the phone app. */
async function openSettings() {
  const app = await setupSharedReadApp();
  const { bgModules, globalLogic } = app;
  const requests: RestoreRequest[] = [];
  Object.assign(window, {
    __memexHostEnvironment: MOBILE_APP,
    ReactNativeWebView: {
      postMessage: (message: string) => requests.push(JSON.parse(message)),
    },
  });
  const failures: unknown[] = [];
  bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") failures.push(event.options?.context);
  });
  const { logic } = await setupLogicTest(
    {},
    () =>
      new SettingsLogic({
        services: app.uiServices,
        bgModules,
        globalLogic,
        storage: {} as never,
        initialInputs: {
          events: globalLogic.events,
          uiCapabilities: createAppUICapabilities(),
          userProfileImageService: app.uiServices.userProfileImage,
        },
      }),
  );
  failures.length = 0;
  const server = holdCloudCalls(app.cloud, "restore-ios-purchase");
  return {
    logic,
    requests,
    failures,
    server,
    shown: () => ({
      state: logic.state.restorePurchaseState,
      error: logic.state.restorePurchaseError,
      outcome: logic.state.restorePurchaseResult?.outcome ?? null,
    }),
    startRestore: async () => {
      const index = requests.length;
      const restore = logic.restorePurchase();
      await vi.waitFor(() => expect(requests).toHaveLength(index + 1));
      return { restore, request: requests[index] };
    },
    /** The event that the app dispatches in the page with its answer. */
    answer: (
      { requestId, source }: RestoreRequest,
      result: { outcome: string; error?: string } = { outcome: "up_to_date" },
    ) =>
      window.dispatchEvent(
        new window.CustomEvent(MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE, {
          detail: { requestId, source, ...result },
        }),
      ),
    signInSecond: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
  };
}

const NOTHING = { state: "pristine", error: null, outcome: null };
const RESTORED = { state: "success", error: null, outcome: "up_to_date" };

/** The timers of the page only. The database keeps its own. */
function holdTimers() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  return () => vi.advanceTimersByTimeAsync(NO_ANSWER_MS);
}

it("restores a purchase after the app answers", async () => {
  const page = await openSettings();
  const { restore, request } = await page.startRestore();
  expect(request.type).toBe(MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE);

  page.answer(request);
  (await page.server.next()).reply.resolve({ outcome: "up_to_date" });
  await restore;

  await vi.waitFor(() => expect(page.shown()).toEqual(RESTORED));
  expect(page.failures).toEqual([]);
}, 15000);

it("does not restore the purchase of one account for the next one", async () => {
  const page = await openSettings();
  const first = await page.startRestore();
  await page.signInSecond();
  page.answer(first.request);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(page.server.calls).toHaveLength(0);
  expect(page.shown()).toEqual(NOTHING);
  expect(page.failures).toEqual(["settings-restore-purchase"]);

  const second = await page.startRestore();
  page.answer(second.request);
  (await page.server.next()).reply.resolve({ outcome: "up_to_date" });
  await second.restore;
  await vi.waitFor(() => expect(page.shown()).toEqual(RESTORED));
}, 15000);

it("keeps a restore of the next account when the earlier one ends", async () => {
  const page = await openSettings();
  const first = await page.startRestore();
  page.answer(first.request);
  const { reply } = await page.server.next();

  await page.signInSecond();
  const second = await page.startRestore();
  reply.resolve({ outcome: "no_purchase" });
  await first.restore;
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(page.shown()).toEqual({ ...NOTHING, state: "running" });

  page.answer(second.request);
  (await page.server.next(1)).reply.resolve({ outcome: "up_to_date" });
  await second.restore;
  await vi.waitFor(() => expect(page.shown()).toEqual(RESTORED));
  expect(page.failures).toEqual([]);
}, 15000);

it("does not show the next account a completed restore", async () => {
  const page = await openSettings();
  const { restore, request } = await page.startRestore();
  page.answer(request);
  (await page.server.next()).reply.resolve({ outcome: "up_to_date" });
  await restore;
  await vi.waitFor(() => expect(page.shown()).toEqual(RESTORED));

  await page.signInSecond();

  expect(page.shown()).toEqual(NOTHING);
}, 15000);

it("lets the user start again when the app never answers", async () => {
  const page = await openSettings();
  const waitForApp = holdTimers();
  await page.startRestore();
  await waitForApp();
  await vi.waitFor(() =>
    expect(page.shown()).toEqual({
      state: "error",
      error: "Could not restore purchase.",
      outcome: "error",
    }),
  );
  expect(page.failures).toEqual(["settings-restore-purchase"]);

  const again = await page.startRestore();
  expect(page.shown()).toEqual({ ...NOTHING, state: "running" });
  // The app answers the first request late. The page shows the newest one.
  page.answer(page.requests[0], { outcome: "error", error: "Cancelled" });
  await vi.advanceTimersByTimeAsync(50);
  expect(page.shown()).toEqual({ ...NOTHING, state: "running" });

  page.answer(again.request);
  (await page.server.next()).reply.resolve({ outcome: "up_to_date" });
  await again.restore;
  await vi.waitFor(() => expect(page.shown()).toEqual(RESTORED));
  expect(page.failures).toEqual(["settings-restore-purchase"]);
}, 15000);

it("finishes a restore that the app answers late", async () => {
  const page = await openSettings();
  const waitForApp = holdTimers();
  const { restore, request } = await page.startRestore();
  await waitForApp();
  await restore;
  expect(page.shown().state).toBe("error");

  page.answer(request);
  (await page.server.next()).reply.resolve({ outcome: "transferred" });

  await vi.waitFor(() =>
    expect(page.shown()).toEqual({ ...RESTORED, outcome: "transferred" }),
  );
  expect(page.failures).toEqual(["settings-restore-purchase"]);
}, 15000);

it("finishes a restore after the page closes and reports its failure", async () => {
  const page = await openSettings();
  const { restore, request } = await page.startRestore();
  const closed = page.logic.cleanup();

  page.answer(request);
  (await page.server.next()).reply.reject(new Error("offline"));
  await Promise.all([restore, closed]);

  await vi.waitFor(() =>
    expect(page.failures).toEqual(["settings-restore-purchase"]),
  );
}, 15000);
