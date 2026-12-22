// @vitest-environment jsdom
import { expect, it } from "vitest";
import { PdfAnnotationSubtype } from "@embedpdf/models";
import { setupEmbedPdfLinkClickNavigation } from "./embedpdf-link-navigation";
import {
  createAnnotationScope,
  DOCUMENT_ID,
  highlightAnnotation,
  rect,
} from "./test-fixtures/embedpdf-fakes";

type LinkParams = Parameters<typeof setupEmbedPdfLinkClickNavigation>[0];

const TARGET = { type: "destination", destination: { pageIndex: 7 } };

function setup(element = document.createElement("div")) {
  const navigations: unknown[] = [];
  let clearedSelections = 0;
  const { scope } = createAnnotationScope([
    highlightAnnotation({
      id: "link-1",
      type: PdfAnnotationSubtype.LINK,
      rect: rect(100, 100, 50, 20),
      target: TARGET,
    }),
  ]);
  const stop = setupEmbedPdfLinkClickNavigation({
    element,
    container: element,
    annotation: {
      forDocument: () => ({
        ...scope,
        navigateTarget: (target: unknown) => navigations.push(target),
      }),
    },
    selection: {
      forDocument: () => ({
        clear: () => {
          clearedSelections += 1;
        },
      }),
    },
    scroll: {
      forDocument: () => ({
        getRectPositionForPage: (_pageIndex: number, value: unknown) => value,
      }),
    },
    viewport: {
      forDocument: () => ({
        getMetrics: () => ({ scrollLeft: 0, scrollTop: 60 }),
      }),
    },
    getDocumentId: () => DOCUMENT_ID,
  } as unknown as LinkParams);
  const dispatch = (type: string, x: number, y: number, button = 0) => {
    const event = new MouseEvent(type, {
      clientX: x,
      clientY: y,
      button,
      cancelable: true,
    });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return {
    navigations,
    clearedSelections: () => clearedSelections,
    dispatch,
    stop,
  };
}

it("follows a link that is pressed and released in place", () => {
  const { navigations, clearedSelections, dispatch } = setup();
  dispatch("pointerdown", 120, 50);
  expect(dispatch("click", 122, 51)).toBe(true);
  expect(navigations).toEqual([TARGET]);
  expect(clearedSelections()).toBe(1);
  dispatch("click", 122, 51);
  expect(navigations).toHaveLength(1);
});

it("does not follow a link after a drag, beside it, or with another button", () => {
  const { navigations, dispatch } = setup();
  dispatch("pointerdown", 120, 50);
  dispatch("click", 124, 50);
  dispatch("pointerdown", 90, 50);
  dispatch("click", 90, 50);
  dispatch("pointerdown", 120, 50, 2);
  dispatch("click", 120, 50);
  dispatch("pointerdown", 120, 50);
  dispatch("pointercancel", 120, 50);
  dispatch("click", 120, 50);
  expect(navigations).toEqual([]);
});

it("removes each listener that it added", () => {
  const element = document.createElement("div");
  const listeners = new Map<string, unknown>();
  element.addEventListener = (type: string, handler: unknown) =>
    void listeners.set(type, handler);
  element.removeEventListener = (type: string, handler: unknown) => {
    if (listeners.get(type) === handler) {
      listeners.delete(type);
    }
  };
  const { stop } = setup(element);
  expect([...listeners.keys()]).toEqual([
    "pointerdown",
    "pointercancel",
    "click",
  ]);
  stop();
  expect(listeners.size).toBe(0);
});
