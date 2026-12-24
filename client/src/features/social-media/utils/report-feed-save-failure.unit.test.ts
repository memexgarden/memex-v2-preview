import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { reportFeedSaveFailureEffect } from "./report-feed-save-failure";

async function report(error: unknown, openPricingPage = async () => {}) {
  const reported: unknown[] = [];
  const requestUpgradeFlow = vi.fn(openPricingPage);
  await Effect.runPromise(
    reportFeedSaveFailureEffect({
      error,
      context: "cs-feed-save",
      upgrade: { source: "feed-save" },
      deps: {
        getServices: () => ({ upgradeFlow: { requestUpgradeFlow } }),
        bgModules: {
          errorHandling: {
            events: { emitDetached: (event: unknown) => reported.push(event) },
          },
        },
      } as unknown as Parameters<typeof reportFeedSaveFailureEffect>[0]["deps"],
    }),
  );
  return { reported, requestUpgradeFlow };
}

const noCredits = (errorCode: string) =>
  Object.assign(new Error("no credits"), { errorCode });
const captured = (error: Error) => ({
  type: "captureError",
  error,
  options: { context: "cs-feed-save", errorClass: "red" },
});

it.each(["INSUFFICIENT_CREDITS", "SAVE_CONTENT_INSUFFICIENT_CREDITS"])(
  "opens the pricing page and reports nothing for %s",
  async (code) => {
    const { reported, requestUpgradeFlow } = await report(noCredits(code));

    expect(requestUpgradeFlow.mock.calls).toEqual([
      [{ source: "feed-save", pricingHeaderTitle: "You're out of credits" }],
    ]);
    expect(reported).toEqual([]);
  },
);

it("reports a pricing page that does not open", async () => {
  const blocked = new Error("the browser blocked the page");

  const { reported } = await report(
    noCredits("INSUFFICIENT_CREDITS"),
    async () => {
      throw blocked;
    },
  );

  expect(reported).toEqual([captured(blocked)]);
});

it("reports every other failure and opens no page", async () => {
  const offline = new Error("offline");

  const { reported, requestUpgradeFlow } = await report(offline);

  expect(reported).toEqual([captured(offline)]);
  expect(requestUpgradeFlow).not.toHaveBeenCalled();
});
