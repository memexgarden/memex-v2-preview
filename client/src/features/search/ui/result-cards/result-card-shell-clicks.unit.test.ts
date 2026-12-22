// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  annotation,
  fire,
  mountResultCard,
  video,
} from "./test-result-card-shell";

type Mounted = Awaited<ReturnType<typeof mountResultCard>>;
type ClickParams = Parameters<Mounted["logic"]["handleCardClick"]>[1];

const click = (
  { logic, find }: Mounted,
  params: Partial<ClickParams> = {},
  id = "plain",
  init: MouseEventInit = {},
) => {
  const actions = {
    onClick: vi.fn(),
    onToggleSelection: vi.fn(),
    onSelectRange: vi.fn(),
  };
  const result = fire(
    find(id),
    "click",
    (event) =>
      logic.handleCardClick(event, {
        shouldShowDashboardActionSheet: false,
        entityId: video.id,
        index: 3,
        ...actions,
        ...params,
      }),
    { init },
  );
  return { ...actions, ...result };
};

describe("click on a card", () => {
  it("opens the result, but not from a control or below an open tag picker", async () => {
    const card = await mountResultCard();
    expect(click(card).onClick).toHaveBeenCalledOnce();
    expect(click(card, {}, "button").onClick).not.toHaveBeenCalled();
    card.logic.runTagAction();
    expect(click(card)).toMatchObject({ isStopped: true });
    expect(click(card).onClick).not.toHaveBeenCalled();
    card.logic.closeTagPicker();
    // The click that closes the tag picker opens nothing.
    expect(click(card).onClick).not.toHaveBeenCalled();
    expect(click(card).onClick).toHaveBeenCalledOnce();
  });

  it("expands a collapsed card first", async () => {
    const card = await mountResultCard({ precalculatedShrinkable: true });
    const disabled = click(card, { disableClickToExpand: true });
    expect(disabled.onClick).toHaveBeenCalledOnce();
    expect(card.logic.state.isCardExpanded).toBe(false);
    const expanding = click(card);
    expect(expanding).toMatchObject({ isPrevented: true, isStopped: true });
    expect(expanding.onClick).not.toHaveBeenCalled();
    expect(card.logic.state.isCardExpanded).toBe(true);
    expect(click(card).onClick).toHaveBeenCalledOnce();
  });

  it("selects with a modifier key", async () => {
    const card = await mountResultCard();
    const range = click(card, {}, "plain", { shiftKey: true });
    expect(range.onSelectRange).toHaveBeenCalledWith(3);
    for (const init of [{ metaKey: true }, { ctrlKey: true }]) {
      const toggle = click(card, {}, "plain", init);
      expect(toggle.onToggleSelection).toHaveBeenCalledWith(video.id, {
        index: 3,
      });
      expect(toggle.onClick).not.toHaveBeenCalled();
    }
    const inSelection = click(card, { isSelectionViewActive: true }, "plain", {
      metaKey: true,
    });
    expect(inSelection.onClick).toHaveBeenCalledOnce();
    const disabled = click(card, { disableActions: true }, "plain", {
      shiftKey: true,
    });
    expect(disabled.onClick).toHaveBeenCalledOnce();
  });

  it.each(["plain", "mobile"])(
    "opens the action sheet of a touch dashboard from %s",
    async (id) => {
      const card = await mountResultCard();
      const params = { shouldShowDashboardActionSheet: true };
      click(card, { ...params, disableActions: true }, id);
      expect(card.logic.state.isMobileActionSheetOpen).toBe(false);
      expect(click(card, params, id).onClick).not.toHaveBeenCalled();
      expect(card.logic.state.isMobileActionSheetOpen).toBe(true);
    },
  );

  it("leaves a modified click on the card link to the browser", async () => {
    const { logic, find } = await mountResultCard();
    const onClick = vi.fn();
    const capture = (
      init: MouseEventInit,
      params: { selectOnlyInteractions?: boolean; isSelection?: boolean } = {},
    ) =>
      fire(
        find("link"),
        "click",
        (event) =>
          logic.handleCardFrameClickCapture(event, {
            selectOnlyInteractions: params.selectOnlyInteractions ?? false,
            isSelectionViewActive: params.isSelection ?? false,
            onClick,
            canExpandCollapsedCard: false,
          }),
        { init },
      );
    expect(capture({ metaKey: true })).toEqual({
      isPrevented: false,
      isStopped: true,
    });
    expect(capture({})).toEqual({ isPrevented: true, isStopped: false });
    expect(capture({ metaKey: true }, { isSelection: true })).toEqual({
      isPrevented: true,
      isStopped: false,
    });
    expect(onClick).not.toHaveBeenCalled();
    expect(capture({}, { selectOnlyInteractions: true })).toEqual({
      isPrevented: true,
      isStopped: true,
    });
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("expands a collapsed note in the capture phase, not from a tag or control", async () => {
    const { logic, find } = await mountResultCard({
      entity: annotation,
      precalculatedShrinkable: true,
    });
    const capture = (id: string, type: "annotation" | "youtube") =>
      fire(find(id), "click", (event) =>
        logic.handleCardClickCapture(event, type),
      );
    capture("plain", "youtube");
    for (const id of ["tag", "mobile", "button"]) capture(id, "annotation");
    expect(logic.state.isCardExpanded).toBe(false);
    expect(capture("plain", "annotation").isPrevented).toBe(true);
    expect(logic.state.isCardExpanded).toBe(true);
  });

  it("keeps clicks outside the open tag picker away from the card", async () => {
    const { logic, find } = await mountResultCard();
    logic.runTagAction();
    logic.setTagPickerSurfaceElement(find("content"));
    const capture = (id: string) =>
      fire(find(id), "click", (event) =>
        logic.handleCardClickCapture(event, "youtube"),
      ).isStopped;
    expect(capture("text")).toBe(false);
    expect(capture("plain")).toBe(true);
    find("plain").dataset.memexOverlay = "true";
    expect(capture("plain")).toBe(false);
  });

  it("passes a double click on, but not from a tag or control", async () => {
    const { logic, find } = await mountResultCard();
    const onDoubleClick = vi.fn();
    const doubleClick = (id: string) =>
      fire(find(id), "dblclick", (event) =>
        logic.handleCardDoubleClick(event, onDoubleClick),
      );
    expect(doubleClick("tag").isStopped).toBe(false);
    expect(doubleClick("button").isStopped).toBe(true);
    expect(onDoubleClick).not.toHaveBeenCalled();
    doubleClick("plain");
    expect(onDoubleClick).toHaveBeenCalledOnce();
  });
});

describe("expand and collapse controls", () => {
  const key = (value: string) =>
    ({
      key: value,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    }) as never;

  it("expands from text, footer and keys, and collapses again", async () => {
    const { logic, find } = await mountResultCard({
      precalculatedShrinkable: true,
    });
    const isExpandedAfter = (action: () => void) => {
      action();
      return logic.state.isCardExpanded;
    };
    const collapse = () =>
      fire(find("plain"), "click", logic.handleCollapseControlClick);
    const press = (id: string, handler: (event: never) => void) => () =>
      fire(find(id), "click", handler);
    expect(isExpandedAfter(press("button", logic.handleTextClick))).toBe(false);
    expect(isExpandedAfter(press("text", logic.handleTextClick))).toBe(true);
    expect(isExpandedAfter(collapse)).toBe(false);
    expect(isExpandedAfter(press("plain", logic.handleShrunkFooterClick))).toBe(
      true,
    );
    const collapseKey = (value: string) => () =>
      logic.handleCollapseControlKeyDown(key(value));
    expect(isExpandedAfter(collapseKey("a"))).toBe(true);
    expect(isExpandedAfter(collapseKey("Enter"))).toBe(false);
    const expandKey = (value: string) => () =>
      logic.handleExpandControlKeyDown(key(value));
    expect(isExpandedAfter(expandKey("a"))).toBe(false);
    expect(isExpandedAfter(expandKey(" "))).toBe(true);
  });

  it("collapses when the inputs disable the controls and opens the quoted post only when expanded", async () => {
    const card = await mountResultCard({
      precalculatedShrinkable: true,
      gateQuotedTweetExpansion: true,
    });
    expect(card.logic.state.shouldExpandQuotedTweet).toBe(false);
    click(card);
    expect(card.logic.state.shouldExpandQuotedTweet).toBe(true);
    card.logic.receiveInputs({
      ...card.inputs,
      precalculatedShrinkable: true,
      gateQuotedTweetExpansion: true,
      disableExpandControls: true,
    });
    expect(card.logic.state.isCardExpanded).toBe(false);
    expect(card.logic.state.shouldExpandQuotedTweet).toBe(false);
    click(card);
    expect(card.logic.state.isCardExpanded).toBe(false);
    card.logic.receiveInputs({
      ...card.inputs,
      gateQuotedTweetExpansion: true,
      forceExpanded: true,
    });
    expect(card.logic.state.shouldExpandQuotedTweet).toBe(true);
  });

  it("scrolls the collapsed card back in the next frame", async () => {
    const card = await mountResultCard({ precalculatedShrinkable: true });
    const frames = new Map<number, FrameRequestCallback>();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => {
      frames.set(frames.size + 1, frame);
      return frames.size;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      frames.delete(id);
    });
    const scrollBy = vi.spyOn(window, "scrollBy").mockReturnValue(undefined);
    let top = 40;
    card.card.getBoundingClientRect = () => ({ top }) as DOMRect;
    click(card);
    top = -260;
    fire(card.find("plain"), "click", card.logic.handleCollapseControlClick);
    expect(scrollBy).not.toHaveBeenCalled();
    for (const frame of frames.values()) frame(0);
    expect(scrollBy).toHaveBeenCalledWith({ top: -300, behavior: "auto" });
    frames.clear();
    fire(card.find("plain"), "click", card.logic.handleCollapseControlClick);
    await card.logic.cleanup();
    expect(frames.size).toBe(0);
  });
});
