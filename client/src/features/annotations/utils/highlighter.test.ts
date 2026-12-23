// @vitest-environment jsdom
import type { CryptoServiceInterface } from "@app/common/features/core/services/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Highlighter } from "./highlighter";

const cryptoService = {
  randomBytes: (length: number) => new Uint8Array(length).fill(7),
} as unknown as CryptoServiceInterface;

function createRange(params: {
  start: [Node, number];
  end: [Node, number];
}): Range {
  const range = document.createRange();
  range.setStart(...params.start);
  range.setEnd(...params.end);
  return range;
}

function setRect(
  element: Element,
  rect: { left: number; top: number; width: number; height: number },
): void {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    ...rect,
    x: rect.left,
    y: rect.top,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    toJSON: () => rect,
  });
}

/** The page structure that PDF.js renders, with one text span. */
function renderPdfPage() {
  document.body.innerHTML = `
    <div class="page" style="border: 10px solid black">
      <div class="canvasWrapper"><canvas></canvas></div>
      <div class="textLayer"><span>First line</span><span>Second line</span></div>
    </div>`;
  const page = document.querySelector<HTMLElement>(".page")!;
  setRect(page, { left: 100, top: 50, width: 420, height: 820 });
  setRect(page.querySelector("canvas")!, {
    left: 110,
    top: 60,
    width: 400,
    height: 800,
  });
  const [first, second] = Array.from(
    page.querySelectorAll<HTMLElement>(".textLayer span"),
  );
  return { page, first, second };
}

function selectText(element: Element): Range {
  const text = element.firstChild as Text;
  return createRange({ start: [text, 0], end: [text, text.data.length] });
}

describe("Highlighter", () => {
  let highlighter: Highlighter;

  beforeEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    highlighter = new Highlighter(document.body, cryptoService);
  });

  it("wraps only the selected part of the first and last text node", () => {
    document.body.innerHTML =
      "<p>Hello <b>brave new</b> world of text</p><p>outside</p>";
    const paragraph = document.querySelector("p")!;

    const highlights = highlighter.highlightRange(
      createRange({
        start: [paragraph.firstChild!, 2],
        end: [paragraph.lastChild!, 6],
      }),
      "user-highlights",
    );

    expect(highlights.map((highlight) => highlight.textContent)).toEqual([
      "llo ",
      "brave new",
      " world",
    ]);
    expect(highlights[0].className).toBe("memex-highlight user-highlights");
    expect(paragraph.textContent).toBe("Hello brave new world of text");
  });

  it("wraps a selection inside one text node", () => {
    document.body.innerHTML = "<p>one two three</p>";
    const text = document.querySelector("p")!.firstChild!;

    const highlights = highlighter.highlightRange(
      createRange({ start: [text, 4], end: [text, 7] }),
    );

    expect(
      Array.from(document.querySelector("p")!.childNodes).map((node) => [
        node.nodeName.toLowerCase(),
        node.textContent,
      ]),
    ).toEqual([
      ["#text", "one "],
      ["memex-highlight", "two"],
      ["#text", " three"],
    ]);
    expect(highlights).toHaveLength(1);
  });

  it("groups adjacent text nodes and skips white space between blocks", () => {
    document.body.innerHTML = "<ul><li></li>\n  <li>second</li></ul>";
    const [firstItem, secondItem] = document.querySelectorAll("li");
    firstItem.append(document.createTextNode("fir"));
    firstItem.append(document.createTextNode("st"));

    const highlights = highlighter.highlightRange(
      createRange({
        start: [firstItem.firstChild!, 0],
        end: [secondItem.firstChild!, 6],
      }),
    );

    expect(highlights.map((highlight) => highlight.textContent)).toEqual([
      "first",
      "second",
    ]);
  });

  it("creates no highlight for a collapsed range", () => {
    document.body.innerHTML = "<p>text</p>";
    const text = document.querySelector("p")!.firstChild!;

    expect(
      highlighter.highlightRange(
        createRange({ start: [text, 2], end: [text, 2] }),
      ),
    ).toEqual([]);
    expect(document.querySelector("p")!.childNodes).toHaveLength(1);
  });

  it("draws PDF highlights relative to the page content inside its border", () => {
    const { page, first } = renderPdfPage();
    const originalRect = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        return this.localName === "memex-highlight"
          ? ({ left: 210, top: 140, width: 100, height: 40 } as DOMRect)
          : originalRect.call(this);
      },
    );

    const [highlight] = highlighter.highlightRange(selectText(first), "blue");

    const layer = page.querySelector<SVGSVGElement>(".memex-highlight-layer")!;
    expect(layer.parentElement).toBe(page);
    expect({
      left: layer.style.left,
      top: layer.style.top,
      width: layer.style.width,
      height: layer.style.height,
      pointerEvents: layer.style.pointerEvents,
    }).toEqual({
      left: "10px",
      top: "10px",
      width: "400px",
      height: "800px",
      pointerEvents: "none",
    });
    const rect = layer.querySelector("rect")!;
    expect(highlight.svgHighlight).toBe(rect);
    expect(
      ["x", "y", "width", "height", "class"].map((name) =>
        rect.getAttribute(name),
      ),
    ).toEqual(["25%", "10%", "25%", "5%", "hypothesis-svg-highlight blue"]);
    expect(highlight.classList.contains("is-transparent")).toBe(true);
  });

  it("keeps one SVG layer per PDF page and removes only its own rectangle", () => {
    const { page, first, second } = renderPdfPage();

    const firstHighlights = highlighter.highlightRange(selectText(first));
    highlighter.highlightRange(selectText(second));
    expect(page.querySelectorAll(".memex-highlight-layer")).toHaveLength(1);
    expect(page.querySelectorAll("rect")).toHaveLength(2);

    highlighter.removeHighlights(firstHighlights);

    expect(page.querySelectorAll("rect")).toHaveLength(1);
    expect(first.innerHTML).toBe("First line");
    expect(second.querySelector("memex-highlight")).not.toBeNull();
  });

  it("draws no SVG highlight for a page that is not rendered", () => {
    const { page, first } = renderPdfPage();
    first.innerHTML =
      '<span class="annotator-placeholder">Loading annotations...</span>';

    const highlights = highlighter.highlightRange(
      selectText(first.firstElementChild!),
    );

    expect(highlights).toHaveLength(1);
    expect(page.querySelector(".memex-highlight-layer")).toBeNull();
  });
});
