// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShapeAnchor } from "../types/annotator";
import type {
  PageSelector,
  Selector,
  ShapeSelector,
  TextQuoteSelector,
} from "../types/api";
import type {
  EventBus,
  PDFPageView,
  PDFViewer,
  PDFViewerApplication,
} from "../types/pdfjs";
import { anchor, describe as describeRange, purgeCache } from "./pdf";
import {
  registerPDFViewerApplication,
  unregisterPDFViewerApplication,
} from "./pdf-viewer-context";
import { describeShape } from "../utils/pdf-shape-anchor";

const PAGE_WIDTH = 200;
const PAGE_HEIGHT = 400;

/** Pages without a registered PDF.js application, one span per text part. */
function renderPages(pages: string[][]): HTMLElement[] {
  document.body.innerHTML = `<main>${pages
    .map(
      (spans, index) =>
        `<div class="page" data-page-number="${index + 1}"><div class="textLayer">${spans
          .map((text) => `<span>${text}</span>`)
          .join("")}</div></div>`,
    )
    .join("")}</main>`;
  const elements = Array.from(document.querySelectorAll<HTMLElement>(".page"));
  for (const element of elements) {
    Object.defineProperty(element, "clientWidth", { value: PAGE_WIDTH });
    Object.defineProperty(element, "clientHeight", { value: PAGE_HEIGHT });
  }
  return elements;
}

function quote(
  exact: string,
  context: Pick<TextQuoteSelector, "prefix" | "suffix"> = {},
): TextQuoteSelector {
  return { type: "TextQuoteSelector", exact, ...context };
}

function pageOf(range: Range): string | null | undefined {
  return range.startContainer.parentElement
    ?.closest(".page")
    ?.getAttribute("data-page-number");
}

async function anchorText(selectors: Selector[]): Promise<Range> {
  const result = await anchor(selectors);
  if (!(result instanceof Range)) {
    throw new Error("Expected a text range");
  }
  return result;
}

async function anchorShape(
  page: PageSelector,
  shape: ShapeSelector["shape"],
): Promise<ShapeAnchor> {
  return (await anchor([
    page,
    { type: "ShapeSelector", anchor: "page", shape },
  ])) as ShapeAnchor;
}

function stubElementsFromPoint(elements: Element[]): void {
  Object.defineProperty(document, "elementsFromPoint", {
    configurable: true,
    value: () => elements,
  });
}

describe("PDF anchoring", () => {
  let application: PDFViewerApplication | null = null;

  function register(viewer: PDFViewer): void {
    application = { pdfViewer: viewer } as PDFViewerApplication;
    registerPDFViewerApplication(application);
  }

  beforeEach(() => {
    purgeCache();
    document.body.innerHTML = "";
  });

  afterEach(() => {
    if (application) {
      unregisterPDFViewerApplication(application);
      application = null;
    }
    Reflect.deleteProperty(document, "elementsFromPoint");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reports that no viewer is available without PDF pages", async () => {
    await expect(anchor([quote("text")])).rejects.toThrow(
      "PDFViewerApplication is not available",
    );
  });

  it("finds a quote when the white space differs from the page text", async () => {
    renderPages([["alpha beta"], ["gam", "ma\u00a0delta\n"]]);

    const range = await anchorText([quote("gamma  del ta")]);

    expect(range.toString()).toBe("gamma\u00a0delta");
    expect(pageOf(range)).toBe("2");
  });

  it("ignores nonbreaking spaces inside a quote", async () => {
    renderPages([["a\u00a0\u00a0\u00a0\u00a0\u00a0\u00a0b"]]);

    const range = await anchorText([quote("ab")]);

    expect(range.toString().replaceAll("\u00a0", "")).toBe("ab");
  });

  it("prefers the page that the text position points to", async () => {
    renderPages([["same word"], ["same word"], ["same word"]]);

    // Position 20 is in page 3, but its text there is not the quote, so the
    // quote search starts at that page.
    const range = await anchorText([
      { type: "TextPositionSelector", start: 20, end: 24 },
      quote("same"),
    ]);

    expect(pageOf(range)).toBe("3");
    expect(range.toString()).toBe("same");
  });

  it("rejects a quote that is not in the document", async () => {
    renderPages([["alpha"]]);

    await expect(anchor([quote("zzzzzzzzzz")])).rejects.toThrow(
      "Quote not found",
    );
  });

  it("describes a selection with selectors that anchor to the same text", async () => {
    const [, page] = renderPages([["first page"], ["Hello ", "PDF world"]]);
    page.setAttribute("data-page-label", "ii");
    const [firstSpan, secondSpan] = page.querySelectorAll("span");
    const selection = document.createRange();
    selection.setStart(firstSpan.firstChild!, 0);
    selection.setEnd(secondSpan.firstChild!, 3);

    const selectors = await describeRange(selection);

    expect(selectors[0]).toEqual({
      type: "TextPositionSelector",
      start: 10,
      end: 19,
    });
    expect(selectors[1]).toMatchObject({ exact: "Hello PDF" });
    expect(selectors[2]).toEqual({
      type: "PageSelector",
      index: 1,
      label: "ii",
    });
    expect((await anchorText(selectors)).toString()).toBe("Hello PDF");
  });

  it("rejects a selection across two pages", async () => {
    const [first, second] = renderPages([["one"], ["two"]]);
    const selection = document.createRange();
    selection.setStart(first.querySelector("span")!.firstChild!, 0);
    selection.setEnd(second.querySelector("span")!.firstChild!, 2);

    await expect(describeRange(selection)).rejects.toThrow(
      "Selecting across page breaks is not supported",
    );
  });

  it("waits for the pages of a loading document and anchors to a placeholder", async () => {
    const listeners = new Map<string, Set<() => void>>();
    const eventBus: EventBus = {
      on: (event, listener) => {
        const eventListeners = listeners.get(event) ?? new Set();
        eventListeners.add(listener);
        listeners.set(event, eventListeners);
      },
      off: (event, listener) => {
        listeners.get(event)?.delete(listener);
      },
    };
    const div = document.createElement("div");
    document.body.append(div);
    let pageView: PDFPageView | null = null;
    register({
      eventBus,
      pagesCount: 1,
      getPageView: () => pageView,
    } as unknown as PDFViewer);

    let settled = false;
    const pending = anchorText([quote("text")]).finally(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);

    pageView = {
      div,
      renderingState: 0,
      textLayer: null,
      pdfPage: { getTextContent: async () => ({ items: [{ str: "text" }] }) },
    } as unknown as PDFPageView;
    for (const listener of listeners.get("pagesloaded") ?? []) {
      listener();
    }

    const range = await pending;
    expect(range.toString()).toBe("Loading annotations...");
    expect(div.querySelector(".annotator-placeholder")).not.toBeNull();
    expect(listeners.get("pagesloaded")?.size).toBe(0);
  });

  it.each([
    [{ renderingDone: false }, false],
    [{ endOfContent: true }, true],
    [{}, false],
  ])(
    "anchors in the text layer only when it is complete (%j)",
    async (
      layer: { renderingDone?: boolean; endOfContent?: boolean },
      done,
    ) => {
      const div = document.createElement("div");
      const textLayerDiv = document.createElement("div");
      textLayerDiv.innerHTML = `<span>text</span>${
        layer.endOfContent ? '<div class="endOfContent"></div>' : ""
      }`;
      div.append(textLayerDiv);
      document.body.append(div);
      register({
        pagesCount: 1,
        getPageView: () => ({
          div,
          renderingState: 3,
          textLayer: { div: textLayerDiv, renderingDone: layer.renderingDone },
          pdfPage: {
            getTextContent: async () => ({ items: [{ str: "text" }] }),
          },
        }),
      } as unknown as PDFViewer);

      const range = await anchorText([quote("text")]);

      expect(range.toString()).toBe(done ? "text" : "Loading annotations...");
    },
  );

  it("maps a rectangle from PDF space to the page and keeps it inside", async () => {
    const [, page] = renderPages([["one"], ["two"]]);

    const result = await anchorShape(
      { type: "PageSelector", index: 1 },
      { type: "rect", left: 150, top: -100, right: 50, bottom: 300 },
    );

    expect(result).toEqual({
      anchor: page,
      coordinates: "anchor",
      shape: { type: "rect", left: 0.25, top: 0.25, right: 0.75, bottom: 1 },
    });
  });

  it("maps a point from PDF space to the page", async () => {
    renderPages([["one"]]);

    const result = await anchorShape(
      { type: "PageSelector", index: 0 },
      { type: "point", x: 20, y: 300 },
    );

    expect(result.shape).toEqual({ type: "point", x: 0.1, y: 0.25 });
  });

  it("rejects a shape without a valid page", async () => {
    renderPages([["one"]]);
    const shape = { type: "point", x: 1, y: 1 } as const;

    await expect(
      anchor([{ type: "ShapeSelector", anchor: "page", shape }]),
    ).rejects.toThrow("Cannot anchor a shape selector without a page");
    await expect(
      anchorShape({ type: "PageSelector", index: 1 }, shape),
    ).rejects.toThrow("PDF page index is invalid");
  });

  it("describes a rectangle in PDF space with the text inside it", async () => {
    const [page] = renderPages([["inside outside"]]);
    page.style.border = "5px solid black";
    vi.spyOn(page, "getBoundingClientRect").mockReturnValue({
      left: 10,
      top: 20,
    } as DOMRect);
    const textLayer = page.querySelector(".textLayer")!;
    stubElementsFromPoint([textLayer, page, document.body]);
    class FakeDOMRect {
      readonly right: number;
      readonly bottom: number;
      constructor(
        readonly left: number,
        readonly top: number,
        readonly width: number,
        readonly height: number,
      ) {
        this.right = left + width;
        this.bottom = top + height;
      }
      get x() {
        return this.left;
      }
      get y() {
        return this.top;
      }
    }
    vi.stubGlobal("DOMRect", FakeDOMRect);
    // Each character is 10px wide and starts at the content edge.
    Range.prototype.getBoundingClientRect = function (this: Range) {
      return new FakeDOMRect(
        15 + this.startOffset * 10,
        25,
        (this.endOffset - this.startOffset) * 10,
        10,
      ) as unknown as DOMRect;
    };

    const selectors = await describeShape({
      type: "rect",
      left: 15,
      top: 25,
      right: 65,
      bottom: 45,
    });
    Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");

    expect(selectors).toEqual([
      { type: "PageSelector", index: 0, label: "1" },
      {
        type: "ShapeSelector",
        anchor: "page",
        shape: {
          type: "rect",
          left: 0,
          top: PAGE_HEIGHT,
          right: 50,
          bottom: PAGE_HEIGHT - 20,
        },
        view: { left: 0, top: PAGE_HEIGHT, right: PAGE_WIDTH, bottom: 0 },
        text: "inside",
      },
    ]);
  });

  it("rejects a described shape outside the pages", async () => {
    renderPages([["one"]]);
    stubElementsFromPoint([document.body]);

    await expect(describeShape({ type: "point", x: 1, y: 1 })).rejects.toThrow(
      "Point is not in a page",
    );
  });
});
