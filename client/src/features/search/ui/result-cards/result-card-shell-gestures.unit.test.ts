// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { IMAGE_NATIVE_FULLSCREEN_TARGET_ATTRIBUTE } from "./constants";
import {
  annotation,
  fire,
  mountResultCard,
  video,
} from "./test-result-card-shell";

const move = (type: string, x: number, y = 0) =>
  window.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y }));
const press = (element: Element, type = "pointerdown") =>
  element.dispatchEvent(
    new PointerEvent(type, { bubbles: true, clientX: 0, clientY: 0 }),
  );
const touch = { pointerType: "touch", button: 0, clientX: 5, clientY: 5 };

describe("card drag", () => {
  it.each(["mouseup", "pointerup", "pointercancel", "dragend"])(
    "allows a drag from the card until %s",
    async (end) => {
      const { card, find } = await mountResultCard();
      press(find("plain"));
      expect(card.draggable).toBe(true);
      window.dispatchEvent(new Event(end));
      expect(card.draggable).toBe(false);
      // The end of the gesture also removes its listeners.
      card.draggable = true;
      for (const type of ["mouseup", "pointerup", "pointercancel", "dragend"]) {
        window.dispatchEvent(new Event(type));
      }
      expect(card.draggable).toBe(true);
    },
  );

  it("allows no drag from selectable text or when the card cannot drag", async () => {
    const { card, find } = await mountResultCard();
    press(find("text"));
    expect(card.draggable).toBe(false);
    card.dataset.resultCardCanDrag = "false";
    press(find("plain"));
    expect(card.draggable).toBe(false);
  });

  it("stops the drag gate of an element that left the card", async () => {
    const { logic, card, find } = await mountResultCard();
    const onFrameElementChange = vi.fn();
    const frameRef = logic.getCardFrameRef(onFrameElementChange);
    expect(logic.getCardFrameRef(onFrameElementChange)).toBe(frameRef);
    press(find("plain"));
    frameRef(null);
    expect(card.draggable).toBe(false);
    press(find("plain"));
    expect(card.draggable).toBe(false);
    expect(onFrameElementChange).toHaveBeenCalledWith(null);
    const nextCard = document.createElement("div");
    nextCard.dataset.resultCardCanDrag = "true";
    frameRef(nextCard);
    press(find("plain"));
    press(find("plain"), "mousedown");
    expect(nextCard.draggable).not.toBe(true);
    frameRef(null);
  });

  it("decides again in the capture handler of the card", async () => {
    const { logic, card, find } = await mountResultCard();
    const down = (id: string, canDrag = true) => {
      fire(find(id), "pointerdown", (event) =>
        logic.handleCardPointerDownCapture(event, { canDrag }),
      );
      return card.draggable;
    };
    expect(down("plain")).toBe(true);
    expect(down("select")).toBe(true);
    expect(down("button")).toBe(false);
    expect(down("text")).toBe(false);
    expect(down("plain", false)).toBe(false);
  });

  it("restores the card when the Logic closes during a drag", async () => {
    const { logic, card, find } = await mountResultCard();
    press(find("plain"));
    await logic.cleanup();
    expect(card.draggable).toBe(false);
  });

  it("gives the drag the content id and stops it on selectable text", async () => {
    const { logic, find } = await mountResultCard();
    const data = new Map<string, string>();
    const start = (id: string, disableActions = false) =>
      fire(find(id), "dragstart", (event: Record<string, unknown>) => {
        const dataTransfer = {
          setData: (type: string, value: string) => data.set(type, value),
          setDragImage: () => {},
        };
        logic.handleDragStart(
          new Proxy(event, {
            get: (source, key) =>
              key === "dataTransfer"
                ? dataTransfer
                : source[key as keyof typeof source],
          }) as never,
          {
            disableActions,
            entity: video,
            isObsidianHostedSurface: false,
            transferInput: {
              userId: undefined,
              tagEntitiesById: {},
              contentEntitiesById: {},
              referencesByContentEntityId: {},
              resultTemplateSettings: {} as never,
            },
          },
        );
      });
    expect(start("text").isPrevented).toBe(true);
    expect(start("plain", true).isPrevented).toBe(false);
    expect(data.size).toBe(0);
    start("plain");
    expect(JSON.parse(data.get("application/x-memex-reference")!)).toEqual({
      contentId: video.id,
    });
  });
});

describe("text selection on a card", () => {
  const select = (find: (id: string) => Element, distance: number) => {
    press(find("text"));
    move("pointermove", distance);
    window.dispatchEvent(new PointerEvent("pointerup"));
  };

  it.each([
    { distance: 10, isSwallowed: true },
    { distance: 3, isSwallowed: false },
  ])(
    "swallows the click after a move of $distance px: $isSwallowed",
    async ({ distance, isSwallowed }) => {
      const { logic, card, find } = await mountResultCard();
      press(find("text"));
      expect(card.dataset.resultCardSelectableContentGesture).toBe("true");
      select(find, distance);
      expect(card.dataset.resultCardSelectableContentGesture).toBeUndefined();
      const click = () =>
        fire(find("text"), "click", (event) =>
          logic.handleCardClickCapture(event, "youtube"),
        );
      expect(click().isPrevented).toBe(isSwallowed);
      expect(click().isPrevented).toBe(false);
    },
  );

  it("allows clicks again 500 ms after a selection", async () => {
    vi.useFakeTimers();
    const { logic, find } = await mountResultCard();
    select(find, 10);
    vi.advanceTimersByTime(500);
    expect(
      fire(find("text"), "click", (event) =>
        logic.handleCardClickCapture(event, "youtube"),
      ).isPrevented,
    ).toBe(false);
  });

  it("forgets the gesture when the Logic closes", async () => {
    const { logic, card, find } = await mountResultCard();
    press(find("text"));
    await logic.cleanup();
    expect(card.dataset.resultCardSelectableContentGesture).toBeUndefined();
  });
});

describe("long press on a card", () => {
  const down = (
    { logic, find }: Awaited<ReturnType<typeof mountResultCard>>,
    id = "plain",
    init = touch,
    isEnabled = true,
  ) =>
    fire(
      find(id),
      "pointerdown",
      (event) => logic.handleCardLongPressPointerDown(event, { isEnabled }),
      { init },
    );

  it("opens the action sheet, vibrates and swallows the click", async () => {
    vi.useFakeTimers();
    const card = await mountResultCard();
    card.connectNativeApp();
    down(card);
    vi.advanceTimersByTime(549);
    expect(card.logic.state.isMobileActionSheetOpen).toBe(false);
    vi.advanceTimersByTime(1);
    expect(card.logic.state.isMobileActionSheetOpen).toBe(true);
    expect(card.modules.actionSheet).toHaveBeenCalled();
    expect(card.nativeMessages).toMatchObject([{ pattern: 35 }]);
    expect(
      fire(card.find("plain"), "click", (event) =>
        card.logic.handleCardClickCapture(event, "youtube"),
      ).isPrevented,
    ).toBe(true);
  });

  it.each([
    ["a mouse press", "plain", { ...touch, pointerType: "mouse" }, true],
    ["a press on a control", "button", touch, true],
    ["a card without the sheet", "plain", touch, false],
  ])("ignores %s", async (_name, id, init, isEnabled) => {
    vi.useFakeTimers();
    const card = await mountResultCard();
    down(card, id, init, isEnabled);
    vi.advanceTimersByTime(600);
    expect(card.logic.state.isMobileActionSheetOpen).toBe(false);
  });

  it("stops after a move of more than 10 px, at the end and at cleanup", async () => {
    vi.useFakeTimers();
    const card = await mountResultCard();
    const { logic, find } = card;
    const moveTo = (clientX: number) =>
      fire(find("plain"), "pointermove", logic.handleCardLongPressPointerMove, {
        init: { ...touch, clientX },
      });
    down(card);
    moveTo(16);
    vi.advanceTimersByTime(600);
    down(card);
    logic.handleCardLongPressPointerEnd();
    vi.advanceTimersByTime(600);
    down(card);
    down(card, "button");
    vi.advanceTimersByTime(600);
    expect(logic.state.isMobileActionSheetOpen).toBe(false);
    down(card);
    moveTo(15);
    vi.advanceTimersByTime(600);
    expect(logic.state.isMobileActionSheetOpen).toBe(true);
    logic.closeMobileActionSheet();
    down(card);
    await logic.cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows an image in the native app instead of the sheet", async () => {
    vi.useFakeTimers();
    const card = await mountResultCard({ entity: annotation });
    const url = "https://example.com/image.png";
    card
      .find("plain")
      .setAttribute(IMAGE_NATIVE_FULLSCREEN_TARGET_ATTRIBUTE, url);
    const openMenu = () =>
      fire(card.find("plain"), "contextmenu", card.logic.handleCardContextMenu);
    expect(openMenu()).toEqual({ isPrevented: false, isStopped: false });
    card.connectNativeApp();
    down(card);
    vi.advanceTimersByTime(550);
    expect(card.logic.state.isMobileActionSheetOpen).toBe(false);
    expect(card.nativeMessages.at(-1)).toMatchObject({ url });
    expect(openMenu()).toEqual({ isPrevented: true, isStopped: true });
    card.logic.openMobileActionSheet();
    expect(card.logic.requestImageNativeFullscreenFromCard()).toBe(true);
    expect(card.logic.state.isMobileActionSheetOpen).toBe(false);
  });
});
