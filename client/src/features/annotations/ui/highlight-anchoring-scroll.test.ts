// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  PAGE,
  createHighlightAnchoringFixture,
  createTestSelector as selector,
} from "./test-highlight-anchoring";

async function setup(
  params: Parameters<typeof createHighlightAnchoringFixture>[0] = {},
) {
  const { createLogic, ...fixture } = createHighlightAnchoringFixture({
    entities: [
      selector("note"),
      selector("late"),
      selector("of-another-user", { user_id: "another-user" }),
    ],
    ...params,
  });
  const { logic } = await setupLogicTest({}, createLogic);
  return { ...fixture, logic };
}

const jumpError = (reason: string) => ({
  type: "showError",
  errorCategory: "red",
  message: `Could not scroll to this highlight. ${reason}`,
});
const NOT_ON_PAGE = jumpError(
  "The page does not show the highlighted content.",
);

afterEach(() => document.body.replaceChildren());

describe("a scroll to a highlight that is not drawn", () => {
  it("draws the highlight and moves the focus to it", async () => {
    const { annotations, incoming } = await setup();
    annotations.anchorable.add("note");

    incoming.emitDetached({ type: "scrollToHighlight", contentId: "note" });

    await vi.waitFor(() => expect(annotations.focused.get("note")).toBe(true));
    expect(annotations.renderCalls).toEqual([["note"]]);
  });

  it("reports a failure to draw it", async () => {
    const { annotations, events, incoming, reports } = await setup();
    const error = new Error("anchoring failed");
    annotations.renderError = error;

    incoming.emitDetached({ type: "scrollToHighlight", contentId: "note" });

    await vi.waitFor(() =>
      expect(events).toEqual([jumpError("Please try again.")]),
    );
    expect(reports).toEqual([
      expect.objectContaining({ type: "captureError", error }),
    ]);
  });

  it.each([
    { contentId: "note", error: NOT_ON_PAGE },
    {
      contentId: "deleted",
      error: jumpError("The highlight is not available."),
    },
  ])("tells why it cannot scroll to $contentId", async (jump) => {
    const { events, incoming, reports } = await setup();

    incoming.emitDetached({
      type: "scrollToHighlight",
      contentId: jump.contentId,
    });

    await vi.waitFor(() => expect(events).toEqual([jump.error]));
    expect(reports).toHaveLength(1);
  });

  it("tells that the filter hides the highlight of another user", async () => {
    const { annotations, events, incoming } = await setup();
    annotations.anchorable.add("of-another-user");
    incoming.emitDetached({
      type: "annotationVisibilityModeChanged",
      showOnlyMyNotes: true,
    });

    incoming.emitDetached({
      type: "scrollToHighlight",
      contentId: "of-another-user",
    });

    await vi.waitFor(() =>
      expect(events).toEqual([jumpError("Only your own notes are shown now.")]),
    );
  });

  it("leaves the message to the viewer that scrolls to its highlights", async () => {
    const { events, logic } = await setup({ viewerIntegration: true });

    await logic.anchorAndScrollToSelector("note");
    await logic.anchorAndScrollToSelector("deleted");

    expect(events).toEqual([]);
  });

  it("draws a highlight again that the page dropped", async () => {
    const { annotations, events, logic } = await setup();
    annotations.anchorable.add("note");
    await logic.anchorAndScrollToSelector("note");
    document.body.replaceChildren();

    await logic.anchorAndScrollToSelector("note");
    expect(annotations.findHighlightsByContentId("note")).toHaveLength(1);
    expect(events).toEqual([]);

    annotations.anchorable.clear();
    document.body.replaceChildren();
    await logic.anchorAndScrollToSelector("note");
    expect(events).toEqual([NOT_ON_PAGE]);
  });

  it("shows nothing for a reference that is not a highlight", async () => {
    const { events, logic } = await setup();

    await logic.anchorAndScrollToSelector(PAGE.id);

    expect(events).toEqual([]);
  });
});

describe("a scroll to a highlight while the page still loads", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("waits for the text of the page", async () => {
    const { annotations, browser, events, logic } = await setup();
    await logic.rerenderHighlightsForCurrentState();

    const jump = logic.anchorAndScrollToSelector("late");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(annotations.focused.get("late")).toBeUndefined();
    annotations.anchorable.add("late");
    browser.changePage();
    await vi.advanceTimersByTimeAsync(1_000);
    await jump;

    expect(annotations.focused.get("late")).toBe(true);
    expect(events).toEqual([]);
  });

  it("tells within some seconds that the text did not come", async () => {
    const { events, logic } = await setup();
    await logic.rerenderHighlightsForCurrentState();

    const jump = logic.anchorAndScrollToSelector("late");
    await vi.advanceTimersByTimeAsync(5_500);
    await jump;

    expect(events).toEqual([NOT_ON_PAGE]);
  });

  it("stops for a newer jump", async () => {
    const { annotations, browser, events, logic } = await setup();
    annotations.anchorable.add("note");
    await logic.rerenderHighlightsForCurrentState();

    const older = logic.anchorAndScrollToSelector("late");
    await logic.anchorAndScrollToSelector("note");
    annotations.anchorable.add("late");
    browser.changePage();
    await vi.advanceTimersByTimeAsync(20_000);
    await older;

    expect(annotations.focused.get("note")).toBe(true);
    expect(annotations.focused.get("late")).toBeUndefined();
    expect(events).toEqual([]);
  });
});
