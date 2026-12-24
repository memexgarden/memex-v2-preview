// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  createHighlightAnchoringFixture,
  createTestSelector as selector,
} from "./test-highlight-anchoring";

async function setup() {
  const { createLogic, ...fixture } = createHighlightAnchoringFixture({
    entities: [selector("note")],
  });
  await setupLogicTest({}, createLogic);
  return fixture;
}

afterEach(() => document.body.replaceChildren());

describe("a scroll to a highlight that is not drawn", () => {
  it("draws the highlight and moves the focus to it", async () => {
    const { annotations, incoming } = await setup();
    annotations.anchorable.add("note");

    incoming.emitDetached({ type: "scrollToHighlight", contentId: "note" });

    await vi.waitFor(() => expect(annotations.focused.get("note")).toBe(true));
    expect(annotations.renderCalls).toEqual([["note"]]);
  });

  it("shows and reports a failure to draw it", async () => {
    const { annotations, events, incoming, reports } = await setup();
    const error = new Error("anchoring failed");
    annotations.renderError = error;

    incoming.emitDetached({ type: "scrollToHighlight", contentId: "note" });

    await vi.waitFor(() =>
      expect(events).toEqual([
        {
          type: "showError",
          errorCategory: "yellow",
          message: "Failed to display highlights.",
        },
      ]),
    );
    expect(reports).toEqual([
      expect.objectContaining({ type: "captureError", error }),
    ]);
  });
});
