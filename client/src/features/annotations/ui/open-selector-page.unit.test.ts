// @vitest-environment jsdom
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  createHighlightAnchoringFixture,
  createTestSelector,
  OTHER_PAGE,
} from "./test-highlight-anchoring";

const text = createTestSelector("other-text", {
  target_id: OTHER_PAGE.id,
  external_id: OTHER_PAGE.external_id,
});

const pageError = new Error("The page request failed");
const reportOf = (error: Error) => ({
  type: "captureError",
  error,
  options: {
    context: "annotations:open-page-and-scroll-to-selector",
    errorClass: "yellow",
  },
});
const PAGE_MESSAGE = {
  type: "showError",
  errorCategory: "red",
  message: "Could not open the page of the highlight.",
};

async function setup(options: { isWebApp: boolean; isBridgeReady: boolean }) {
  const { createLogic, ...fixture } = createHighlightAnchoringFixture({
    entities: [text],
    isWebApp: options.isWebApp,
    overrides: {
      webExtension: {
        isCommandBridgeReady: () => options.isBridgeReady,
        sendCommandBridgeMessage: () =>
          Effect.succeed({ status: "error", message: "No tab" } as never),
      },
      pageInteractions: {
        updateSelector: async () => undefined as never,
        openPageAndScrollToSelector: async () => {
          throw pageError;
        },
        getContentEntities: async () => {
          throw pageError;
        },
      },
    },
  });
  const { logic } = await setupLogicTest({}, createLogic);
  return { logic, ...fixture };
}

describe("the page of a highlight that does not open", () => {
  it.each([
    { name: "in the extension", isWebApp: false },
    { name: "in the web app without the extension", isWebApp: true },
  ])("shows and captures the error $name", async ({ isWebApp }) => {
    const test = await setup({ isWebApp, isBridgeReady: false });

    await test.logic.anchorAndScrollToSelector(text.id);

    expect(test.reports).toEqual([reportOf(pageError)]);
    expect(test.events).toEqual([PAGE_MESSAGE]);
    expect(test.browser.openedUrls).toEqual([]);
  });

  it("shows and captures the error of the link that replaces the extension", async () => {
    const test = await setup({ isWebApp: true, isBridgeReady: true });

    await test.logic.anchorAndScrollToSelector(text.id);

    await vi.waitFor(() => expect(test.events).toEqual([PAGE_MESSAGE]));
    expect(test.reports).toEqual([
      reportOf(new Error("No tab")),
      reportOf(pageError),
    ]);
  });
});
