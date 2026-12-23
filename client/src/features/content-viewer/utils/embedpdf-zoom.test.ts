// @vitest-environment jsdom
import { expect, it } from "vitest";
import type {
  ViewportCapability,
  ZoomCapability,
} from "@embedpdf/react-pdf-viewer";
import { setupEmbedPdfPinchZoomGestures } from "./embedpdf-zoom";
import { DOCUMENT_ID } from "./test-fixtures/embedpdf-fakes";

function touchEvent(type: string, points: Array<[number, number]>): Event {
  const event = new Event(type, { cancelable: true });
  Object.defineProperty(event, "touches", {
    value: points.map(([clientX, clientY]) => ({ clientX, clientY })),
  });
  return event;
}

function setup() {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => new DOMRect(10, 20, 500, 500);
  const zooms: unknown[] = [];
  const scrolls: unknown[] = [];
  let locked = false;
  const stop = setupEmbedPdfPinchZoomGestures({
    element,
    zoom: {
      forDocument: () => ({
        getState: () => ({ currentZoomLevel: 1 }),
        requestZoom: (level: number, center: unknown) =>
          zooms.push({ level, center }),
      }),
    } as unknown as ZoomCapability,
    viewport: {
      forDocument: () => ({
        getMetrics: () => ({ scrollLeft: 100, scrollTop: 200 }),
        scrollTo: (position: unknown) => scrolls.push(position),
      }),
    } as unknown as ViewportCapability,
    getIsNavigationLocked: () => locked,
    getDocumentId: () => DOCUMENT_ID,
  });
  return {
    element,
    zooms,
    scrolls,
    stop,
    lock: () => {
      locked = true;
    },
  };
}

it("zooms around the centre of a pinch and scrolls with it", () => {
  const { element, zooms, scrolls } = setup();
  element.dispatchEvent(
    touchEvent("touchstart", [
      [100, 100],
      [200, 100],
    ]),
  );
  const move = touchEvent("touchmove", [
    [90, 110],
    [240, 110],
  ]);
  element.dispatchEvent(move);

  expect(zooms).toEqual([{ level: 1.5, center: { vx: 155, vy: 90 } }]);
  expect(scrolls).toEqual([{ x: 85, y: 190 }]);
  expect(move.defaultPrevented).toBe(true);
});

it("limits the zoom to 400 percent", () => {
  const { element, zooms } = setup();
  element.dispatchEvent(
    touchEvent("touchstart", [
      [100, 100],
      [110, 100],
    ]),
  );
  element.dispatchEvent(
    touchEvent("touchmove", [
      [0, 100],
      [500, 100],
    ]),
  );
  expect(zooms).toEqual([{ level: 4, center: { vx: 240, vy: 80 } }]);
});

it("does not zoom while a drawing tool locks the navigation, with one finger, or after the pinch ends", () => {
  const pinch = (type: string) =>
    touchEvent(type, [
      [100, 100],
      [200, 100],
    ]);

  const oneFinger = setup();
  oneFinger.element.dispatchEvent(touchEvent("touchstart", [[100, 100]]));
  oneFinger.element.dispatchEvent(pinch("touchmove"));
  expect(oneFinger.zooms).toEqual([]);

  const ended = setup();
  ended.element.dispatchEvent(pinch("touchstart"));
  ended.element.dispatchEvent(new Event("touchend"));
  ended.element.dispatchEvent(pinch("touchmove"));
  expect(ended.zooms).toEqual([]);

  const locked = setup();
  locked.element.dispatchEvent(pinch("touchstart"));
  locked.lock();
  locked.element.dispatchEvent(pinch("touchmove"));
  expect(locked.zooms).toEqual([]);
});

it("removes each listener that it added", () => {
  const element = document.createElement("div");
  const listeners = new Set<string>();
  const handlers = new Map<unknown, number>();
  const key = (type: string, handler: unknown) => {
    if (!handlers.has(handler)) {
      handlers.set(handler, handlers.size);
    }
    return `${type}:${handlers.get(handler)}`;
  };
  element.addEventListener = (type: string, handler: unknown) =>
    void listeners.add(key(type, handler));
  element.removeEventListener = (type: string, handler: unknown) =>
    void listeners.delete(key(type, handler));

  const stop = setupEmbedPdfPinchZoomGestures({
    element,
    zoom: {} as ZoomCapability,
    getDocumentId: () => null,
  });
  expect(listeners.size).toBe(4);
  stop();
  expect(listeners.size).toBe(0);
});
