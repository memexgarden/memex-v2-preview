// @vitest-environment jsdom
import type {
  DrawingSelectorEntity,
  ImageSelectorEntity,
} from "@app/common/features/page-interactions/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  registerViewerAnnotationIntegration,
  unregisterViewerAnnotationIntegration,
  type ViewerAnnotationIntegration,
} from "@/features/core/utils/viewer-annotation-integration";
import type { PDFPageView } from "../types";
import { AnnotationHighlightingService } from "./annotation-highlighting-service";
import { HighlightDom } from "../utils/highlight-dom";

const PAGE_HEIGHT = 400;
const LONG_PRESS_MS = 450;

/** A drawing in PDF space: the origin is the bottom left of the page. */
const DRAWING = {
  id: "drawing-1",
  type: "selector",
  selector_type: "drawing",
  drawing: {
    strokes: [
      {
        points: [
          { x: 50, y: 350 },
          { x: 100, y: 300 },
        ],
        width: 4,
      },
    ],
  },
  position: {
    selectors: [
      { type: "PageSelector", index: 0 },
      {
        type: "ShapeSelector",
        shape: { type: "rect", left: 50, top: 350, right: 100, bottom: 300 },
      },
    ],
  },
} as unknown as DrawingSelectorEntity;

/** jsdom has no PointerEvent. */
function pointer(
  type: string,
  init: {
    button?: number;
    clientX?: number;
    clientY?: number;
    pointerId?: number;
    pointerType?: string;
  } = {},
): MouseEvent {
  const { pointerId = 1, pointerType = "mouse", ...mouse } = init;
  return Object.assign(
    new MouseEvent(type, { bubbles: true, cancelable: true, ...mouse }),
    { pointerId, pointerType },
  );
}

describe("AnnotationHighlightingService drawings", () => {
  let logger: MemoryLoggerService;
  let integration: ViewerAnnotationIntegration;
  let page: HTMLElement;

  beforeEach(() => {
    page = document.createElement("div");
    document.body.replaceChildren(page);
    vi.spyOn(page, "getBoundingClientRect").mockReturnValue({
      width: 200,
      height: PAGE_HEIGHT,
    } as DOMRect);
    const pageView = {
      div: page,
      viewport: {
        convertToViewportPoint: (x: number, y: number) => [x, PAGE_HEIGHT - y],
        convertToPdfPoint: (x: number, y: number) => [x, PAGE_HEIGHT - y],
      },
    } as unknown as PDFPageView;
    integration = {
      viewerKey: "test",
      anchor: async () => ({
        anchor: page,
        shape: { type: "rect", left: 0, top: 0, right: 1, bottom: 1 },
        coordinates: "anchor",
      }),
      describe: async () => [],
      resolvePdfPageView: () => pageView,
    };
    registerViewerAnnotationIntegration(integration);
    logger = new MemoryLoggerService();
  });

  afterEach(() => {
    unregisterViewerAnnotationIntegration(integration);
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  async function renderDrawing(
    onDrawingMove?: (selector: DrawingSelectorEntity) => Promise<void> | void,
  ) {
    const service = new AnnotationHighlightingService({
      dom: new HighlightDom({ document }, new CryptoService(crypto)),
      logger,
    });
    const onDrawingDragStart = vi.fn();
    const onPostClick = vi.fn();
    const rendered = await Effect.runPromise(
      service.renderHighlights([
        {
          ...DRAWING,
          colorValue: "#FDFF95",
          onDrawingDragStart,
          onDrawingMove,
          onPostClick,
        },
      ]),
    );
    const [highlight] = rendered.get(DRAWING.id)!;
    vi.spyOn(highlight, "getBoundingClientRect").mockReturnValue({
      width: 70,
      height: 70,
    } as DOMRect);
    const position = () => [highlight.style.left, highlight.style.top];
    return { highlight, position, onDrawingDragStart, onPostClick };
  }

  it("moves a drawing with the mouse and saves its position in PDF space", async () => {
    const saved: DrawingSelectorEntity[] = [];
    const { highlight, position, onDrawingDragStart, onPostClick } =
      await renderDrawing((selector) => {
        saved.push(selector);
      });
    expect(position()).toEqual(["40px", "40px"]);

    highlight.dispatchEvent(
      pointer("pointerdown", { clientX: 10, clientY: 10 }),
    );
    highlight.dispatchEvent(
      pointer("pointermove", { clientX: 25, clientY: 30 }),
    );
    highlight.dispatchEvent(
      pointer("pointermove", { clientX: 30, clientY: 35 }),
    );
    expect(position()).toEqual(["60px", "65px"]);
    expect(highlight.style.cursor).toBe("grabbing");
    highlight.dispatchEvent(pointer("pointerup", { clientX: 30, clientY: 35 }));
    await vi.waitFor(() => expect(onPostClick).toHaveBeenCalledTimes(1));

    expect(onDrawingDragStart).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(1);
    expect(saved[0].drawing.strokes[0].points).toEqual([
      { x: 70, y: 325 },
      { x: 120, y: 275 },
    ]);
    expect(saved[0].position).toEqual({
      selectors: [
        { type: "PageSelector", index: 0 },
        {
          type: "ShapeSelector",
          shape: { type: "rect", left: 70, top: 325, right: 120, bottom: 275 },
        },
      ],
    });
    expect(highlight.dataset.memexSuppressNextClick).toBe("true");
    expect(highlight.style.cursor).toBe("grab");

    // The next move starts from the position that was saved.
    highlight.dispatchEvent(pointer("pointerdown"));
    highlight.dispatchEvent(pointer("pointermove", { clientX: 10 }));
    highlight.dispatchEvent(pointer("pointerup", { clientX: 10 }));
    await vi.waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1].drawing.strokes[0].points[0]).toEqual({ x: 80, y: 325 });
  });

  it("keeps the drawing inside the page", async () => {
    const { highlight, position } = await renderDrawing(() => undefined);

    highlight.dispatchEvent(pointer("pointerdown"));
    highlight.dispatchEvent(
      pointer("pointermove", { clientX: 900, clientY: -900 }),
    );

    expect(position()).toEqual(["130px", "0px"]);
  });

  it("restores the position when the browser cancels the pointer", async () => {
    const onDrawingMove = vi.fn();
    const { highlight, position } = await renderDrawing(onDrawingMove);

    highlight.dispatchEvent(pointer("pointerdown"));
    highlight.dispatchEvent(pointer("pointermove", { clientX: 20 }));
    highlight.dispatchEvent(pointer("pointercancel"));

    expect(position()).toEqual(["40px", "40px"]);
    expect(onDrawingMove).not.toHaveBeenCalled();
  });

  it("reports a failed move and restores the position", async () => {
    const error = new Error("save failed");
    const { highlight, position, onPostClick } = await renderDrawing(() =>
      Promise.reject(error),
    );

    highlight.dispatchEvent(pointer("pointerdown"));
    highlight.dispatchEvent(pointer("pointermove", { clientX: 20 }));
    highlight.dispatchEvent(pointer("pointerup", { clientX: 20 }));

    await vi.waitFor(() => expect(position()).toEqual(["40px", "40px"]));
    expect(JSON.stringify(logger.entries)).toContain(
      "Failed to move drawing selector",
    );
    expect(onPostClick).not.toHaveBeenCalled();
  });

  it("starts a second drag from the place of a move that is not saved yet", async () => {
    const saves: PromiseWithResolvers<void>[] = [];
    const moved: number[] = [];
    const { highlight, position } = await renderDrawing((selector) => {
      moved.push(selector.drawing.strokes[0].points[0].x);
      const save = Promise.withResolvers<void>();
      saves.push(save);
      return save.promise;
    });
    const drag = (clientX: number) => {
      highlight.dispatchEvent(pointer("pointerdown"));
      highlight.dispatchEvent(pointer("pointermove", { clientX }));
      highlight.dispatchEvent(pointer("pointerup", { clientX }));
    };

    drag(20);
    drag(10);
    expect(moved).toEqual([70, 80]);
    expect(position()).toEqual(["70px", "40px"]);

    saves[0].resolve();
    await saves[0].promise;
    saves[1].reject(new Error("save failed"));
    await vi.waitFor(() => expect(position()).toEqual(["60px", "40px"]));
    drag(5);
    expect(moved).toEqual([70, 80, 75]);
  });

  it("ignores other mouse buttons and other pointers", async () => {
    const { highlight, position } = await renderDrawing(() => undefined);

    highlight.dispatchEvent(pointer("pointerdown", { button: 2 }));
    highlight.dispatchEvent(pointer("pointermove", { clientX: 20 }));
    expect(position()).toEqual(["40px", "40px"]);

    highlight.dispatchEvent(pointer("pointerdown"));
    highlight.dispatchEvent(
      pointer("pointermove", { clientX: 20, pointerId: 2 }),
    );
    expect(position()).toEqual(["40px", "40px"]);
  });

  it("drags with touch only after a long press without a scroll", async () => {
    const { highlight, position } = await renderDrawing(() => undefined);
    vi.useFakeTimers();
    const touch = { pointerType: "touch" };

    highlight.dispatchEvent(pointer("pointerdown", touch));
    highlight.dispatchEvent(pointer("pointermove", { ...touch, clientX: 20 }));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    highlight.dispatchEvent(pointer("pointermove", { ...touch, clientX: 30 }));
    expect(position()).toEqual(["40px", "40px"]);
    highlight.dispatchEvent(pointer("pointerup", touch));

    highlight.dispatchEvent(pointer("pointerdown", touch));
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    highlight.dispatchEvent(pointer("pointermove", { ...touch, clientX: 5 }));
    expect(position()).toEqual(["40px", "40px"]);
    vi.advanceTimersByTime(1);
    highlight.dispatchEvent(pointer("pointermove", { ...touch, clientX: 30 }));
    expect(position()).toEqual(["70px", "40px"]);
  });

  it("does not make a drawing movable without a move handler", async () => {
    const { highlight, position } = await renderDrawing();

    highlight.dispatchEvent(pointer("pointerdown"));
    highlight.dispatchEvent(pointer("pointermove", { clientX: 20 }));

    expect(position()).toEqual(["40px", "40px"]);
    expect(highlight.style.cursor).toBe("pointer");
  });

  it("draws the next image after a drawing and an image that it cannot find", async () => {
    const { anchor } = integration;
    const missing = new Error("no such page");
    let calls = 0;
    integration.anchor = async (params) => {
      calls += 1;
      if (calls < 3) throw missing;
      return anchor(params);
    };
    const image = {
      ...DRAWING,
      selector_type: "image",
      colorValue: "#FDFF95",
    } as unknown as ImageSelectorEntity & { colorValue: string };
    const service = new AnnotationHighlightingService({
      dom: new HighlightDom({ document }, new CryptoService(crypto)),
      logger,
    });

    const rendered = await Effect.runPromise(
      service.renderHighlights([
        { ...DRAWING, colorValue: "#FDFF95" },
        { ...image, id: "image-1" },
        { ...image, id: "image-2" },
      ]),
    );

    expect([...rendered.keys()]).toEqual(["image-2"]);
    expect(page.querySelectorAll(".memex-image-highlight")).toHaveLength(1);
    expect(logger.entries).toEqual([
      expect.objectContaining({ level: "error" }),
      expect.objectContaining({ level: "error" }),
    ]);
  });
});
