// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { buildLandingDemoPricingPath } from "@app/common/features/core/utils/demo-mode/landing-demo-routing";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  WebAppInnerLogic,
  type WebAppInnerLogicInputs,
} from "./web-app-inner-logic";

const USER = { id: "user-1" } as WebAppInnerLogicInputs["user"];

/** Starts the Logic for one address. Each held call ends when the test ends it. */
async function openPage(inputs: Partial<WebAppInnerLogicInputs>) {
  const onboarding = Promise.withResolvers<object | null>();
  const notice = Promise.withResolvers<object | null>();
  const viewer = Promise.withResolvers<object>();
  const errorEvents = new EventEmitter<{
    type: "captureError";
    error: unknown;
    options: { context: string };
  }>();
  const reports: { error: unknown; context: string }[] = [];
  errorEvents.listen(({ error, options }) => {
    reports.push({ error, context: options.context });
  });
  const globalLogic = {
    setTwitterBotDashboardViewer: vi.fn(),
    setTwitterClaimDashboardNotice: vi.fn(),
    applyPricingOnboardingCompletion: vi.fn(),
    requestUpgradeFlow: vi.fn(async () => undefined),
  };
  const { logic } = await setupLogicTest(
    {},
    () =>
      new WebAppInnerLogic({
        initialInputs: {
          auth: {
            refreshIdToken: async () => ({}),
            consumeTwitterClaimDashboardNotice: () => notice.promise,
            resolveTwitterBotDashboardViewer: () => viewer.promise,
          },
          bgModules: {
            onboarding: {
              completeCurrentOnboarding: () => onboarding.promise,
            },
            errorHandling: { events: errorEvents },
          },
          globalLogic,
          hasAuthSession: true,
          loadState: "success",
          user: USER,
          pathname: "/dashboard",
          search: "",
          twitterBotDashboardTid: null,
          twitterBotDashboardViewer: null,
          navigate: vi.fn(),
          renderBeforeLoad: false,
          ...inputs,
        } as WebAppInnerLogicInputs,
      }),
  );
  return { logic, globalLogic, reports, onboarding, notice, viewer };
}

const pricingSearch = new URL(
  buildLandingDemoPricingPath(),
  "https://memex.example",
).search;
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

it("completes the onboarding, then opens the plans", async () => {
  const page = await openPage({ search: pricingSearch });
  const result = { status: "completed" };
  page.onboarding.resolve(result);

  await expect.poll(() => page.logic.state.openPricingState).toBe("success");
  expect(page.globalLogic.applyPricingOnboardingCompletion.mock.calls).toEqual([
    [result],
  ]);
  expect(page.globalLogic.requestUpgradeFlow.mock.calls).toEqual([
    [{ source: "pricing-link" }],
  ]);
  expect(page.reports).toEqual([]);
});

it("reports a failed onboarding completion once after the page closes", async () => {
  const page = await openPage({ search: pricingSearch });
  const error = new Error("onboarding failed");
  await page.logic.cleanup();
  page.onboarding.reject(error);
  await settle();

  expect(page.reports).toEqual([{ error, context: "open pricing from URL" }]);
  expect(page.globalLogic.requestUpgradeFlow).not.toHaveBeenCalled();
});

it("opens no plans when the page closes before the onboarding completes", async () => {
  const page = await openPage({ search: pricingSearch });
  await page.logic.cleanup();
  page.onboarding.resolve(null);
  await settle();

  expect(
    page.globalLogic.applyPricingOnboardingCompletion,
  ).not.toHaveBeenCalled();
  expect(page.globalLogic.requestUpgradeFlow).not.toHaveBeenCalled();
  expect(page.reports).toEqual([]);
});

it("shows and reports a failed upgrade request", async () => {
  const page = await openPage({ search: pricingSearch });
  const error = new Error("checkout failed");
  page.globalLogic.requestUpgradeFlow.mockRejectedValueOnce(error);
  page.onboarding.resolve({ status: "completed" });

  await expect.poll(() => page.logic.state.openPricingState).toBe("error");
  expect(page.logic.state.openPricingError).toBe("checkout failed");
  expect(page.reports).toEqual([{ error, context: "open pricing from URL" }]);
});

it("reports a failed claim notice once, also after the page closes", async () => {
  const context = "web-app:twitter-claim-dashboard-notice";
  const error = new Error("notice failed");
  const open = await openPage({});
  open.notice.reject(error);
  await expect.poll(() => open.logic.state.twitterClaimNoticeError).toBe(true);
  expect(open.reports).toEqual([{ error, context }]);

  const closed = await openPage({});
  await closed.logic.cleanup();
  closed.notice.reject(error);
  await settle();
  expect(closed.reports).toEqual([{ error, context }]);
  expect(closed.logic.state.twitterClaimNoticeError).toBe(false);
});

it("shows a claim notice and drops one that arrives after the page closes", async () => {
  const notice = { kind: "handle-mismatch" };
  const open = await openPage({});
  open.notice.resolve(notice);
  await settle();
  expect(open.globalLogic.setTwitterClaimDashboardNotice.mock.calls).toEqual([
    [notice],
  ]);

  const closed = await openPage({});
  await closed.logic.cleanup();
  closed.notice.resolve(notice);
  await settle();
  expect(
    closed.globalLogic.setTwitterClaimDashboardNotice,
  ).not.toHaveBeenCalled();
});

it.each(["resolve", "reject"] as const)(
  "changes no viewer when the lookup ends with %s after the page closes",
  async (outcome) => {
    const page = await openPage({
      hasAuthSession: false,
      user: null,
      twitterBotDashboardTid: "memexgarden",
    });
    const viewers = page.globalLogic.setTwitterBotDashboardViewer;
    expect(viewers).toHaveBeenCalledOnce();
    await page.logic.cleanup();
    page.viewer[outcome]({ status: "not-found" });
    await settle();
    expect(viewers).toHaveBeenCalledOnce();
  },
);
