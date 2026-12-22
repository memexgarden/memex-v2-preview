import classnames from "classnames";
import type { CryptoServiceInterface } from "@app/common/features/core/services/types";

import { bytesToHexString } from "./shared/random";
import type { ShapeAnchor } from "./types/annotator";
import { isInPlaceholder } from "./anchoring/placeholder";
import { drawHighlightsAbovePDFCanvas } from "./utils/pdf-canvas-highlights";
import { wholeTextNodesInRange } from "./utils/whole-text-nodes";

type HighlightProps = {
  // Associated SVG rect drawn to represent this highlight (in PDFs)
  svgHighlight?: SVGElement;
};

export type HighlightElement = HTMLElement & HighlightProps;

export type ShapeHighlightOptions = {
  useShapeBoundsAsBorderBox?: boolean;
};

/**
 * Manages a collection of highlights under a given root element.
 */
export class Highlighter {
  /** The root element within which all highlighted content and highlights live. */
  root: HTMLElement;

  constructor(
    root: HTMLElement,
    private readonly cryptoService: CryptoServiceInterface,
  ) {
    this.root = root;
  }

  private get ownerDocument(): Document {
    return this.root.ownerDocument;
  }

  /**
   * Create highlights for an annotated region defined by a shape.
   */
  highlightShape(
    region: ShapeAnchor,
    options: ShapeHighlightOptions = {},
  ): HighlightElement[] {
    const { shape, anchor } = region;

    const highlightEl = this.ownerDocument.createElement("memex-highlight");

    // Should match the width used by the `hypothesis-shape-highlight` class.
    const highlightBorderWidth = 3;
    highlightEl.className = "hypothesis-shape-highlight";
    highlightEl.style.position = "absolute";
    highlightEl.style.boxSizing = "border-box";
    highlightEl.style.pointerEvents = "auto";

    // The highlight shape is positioned relative to the anchor element using
    // `calc` so that it stays in the same position if the anchor element is
    // resized, eg. as a result of zooming the page.
    if (shape.type === "rect") {
      const width = shape.right - shape.left;
      const height = shape.bottom - shape.top;
      highlightEl.style.left = `${shape.left * 100}%`;
      highlightEl.style.top = `${shape.top * 100}%`;
      highlightEl.style.width = options.useShapeBoundsAsBorderBox
        ? `${width * 100}%`
        : `calc(${width * 100}% - ${2 * highlightBorderWidth}px)`;
      highlightEl.style.height = options.useShapeBoundsAsBorderBox
        ? `${height * 100}%`
        : `calc(${height * 100}% - ${2 * highlightBorderWidth}px)`;
    } else if (shape.type === "point") {
      const radius = 7;
      highlightEl.style.left = `calc(${shape.x * 100}% - ${radius + highlightBorderWidth}px)`;
      highlightEl.style.top = `calc(${shape.y * 100}% - ${radius + highlightBorderWidth}px)`;
      highlightEl.style.width = `${radius * 2}px`;
      highlightEl.style.height = `${radius * 2}px`;
      highlightEl.style.borderRadius = "50%";
    }

    anchor.append(highlightEl);

    return [highlightEl];
  }

  /**
   * Wraps the DOM Nodes within the provided range with a highlight
   * element of the specified class and returns the highlight Elements.
   *
   * @param range - Range to be highlighted
   * @param [cssClass] - CSS class(es) to add to the highlight elements
   * @return Highlight elements that wrap the text in `range`.
   */
  highlightRange(range: Range, cssClass?: string): HighlightElement[] {
    const textNodes = wholeTextNodesInRange(range);

    // Check if this range refers to a placeholder for not-yet-rendered content in
    // a PDF. These highlights should be invisible.
    const inPlaceholder = textNodes.length > 0 && isInPlaceholder(textNodes[0]);

    // Group text nodes into spans of adjacent nodes. If a group of text nodes are
    // adjacent, we only need to create one highlight element for the group.
    let textNodeSpans: Text[][] = [];
    let prevNode: Node | null = null;
    let currentSpan: Text[] | null = null;

    textNodes.forEach((node) => {
      if (prevNode && prevNode.nextSibling === node) {
        currentSpan?.push(node);
      } else {
        currentSpan = [node];
        textNodeSpans.push(currentSpan);
      }
      prevNode = node;
    });

    // Filter out text node spans that consist only of white space. This avoids
    // inserting highlight elements in places that can only contain a restricted
    // subset of nodes such as table rows and lists.
    const whitespace = /^\s*$/;
    textNodeSpans = textNodeSpans.filter((span) => {
      const parentElement = span[0].parentElement;
      return (
        // Whitespace <span>s should be highlighted since they affect layout in
        // some code editors
        (parentElement?.childNodes.length === 1 &&
          parentElement?.tagName === "SPAN") ||
        // Otherwise ignore white-space only Text node spans
        span.some((node) => !whitespace.test(node.data))
      );
    });

    const highlights: HighlightElement[] = [];
    textNodeSpans.forEach((nodes) => {
      // A custom element name is used here rather than `<span>` to reduce the
      // likelihood of highlights being hidden by page styling.

      const highlightEl = this.ownerDocument.createElement("memex-highlight");
      highlightEl.className = classnames("memex-highlight", cssClass);
      // Preserve the surrounding text size when pages style every element.
      highlightEl.style.setProperty("font-size", "inherit", "important");

      const parent = nodes[0].parentNode as ParentNode;
      parent.replaceChild(highlightEl, nodes[0]);
      nodes.forEach((node) => highlightEl.appendChild(node));

      highlights.push(highlightEl);
    });

    // For PDF highlights, create the highlight effect by using an SVG placed
    // above the page's canvas rather than CSS `background-color` on the highlight
    // element. This enables more control over blending of the highlight with the
    // content below.
    //
    // Drawing these SVG highlights involves measuring the `<memex-highlight>`
    // elements, so we create them only after those elements have all been created
    // to reduce the number of forced reflows. We also skip creating them for
    // unrendered pages for performance reasons.
    if (!inPlaceholder) {
      drawHighlightsAbovePDFCanvas(highlights, cssClass);
    }

    return highlights;
  }

  /**
   * Remove all highlights under a given root element.
   */
  removeAllHighlights() {
    const highlights = Array.from(
      this.root.querySelectorAll("memex-highlight"),
    );
    this.removeHighlights(highlights as HighlightElement[]);
  }

  /**
   * Remove highlights from a range previously highlighted with `highlightRange`.
   */
  removeHighlights(highlights: HighlightElement[]) {
    // Explicitly un-focus highlights to be removed. This ensures associated
    // focused elements are removed from the document.
    setHighlightsFocused(highlights, false, this.cryptoService);
    for (const h of highlights) {
      if (h.classList.contains("memex-drawing-highlight")) {
        h.remove();
        continue;
      }
      if (h.parentNode) {
        const children = Array.from(h.childNodes);
        replaceWith(h, children);
      }
      if (h.svgHighlight) {
        h.svgHighlight.remove();
      }
    }
  }

  /**
   * Set whether the given highlight elements should appear "focused".
   *
   * A highlight can be displayed in a different ("focused") style to indicate
   * that it is current in some other context - for example the user has selected
   * the corresponding annotation in the sidebar.
   */
  setHighlightsFocused(highlights: HighlightElement[], focused: boolean) {
    highlights.forEach((h) => {
      // In PDFs the visible highlight is created by an SVG element, so the focused
      // effect is applied to that. In other documents the effect is applied to the
      // `<memex-highlight>` element.
      if (h.svgHighlight) {
        setSVGHighlightFocused(h.svgHighlight, focused, this.cryptoService);
      } else {
        h.classList.toggle("memex-highlight-focused", focused);
      }
    });
  }

  /**
   * Set whether highlights under the given root element should be visible.
   */
  setHighlightsVisible(visible: boolean) {
    this.root.classList.toggle(showHighlightsClass, visible);
  }

  /**
   * Get the visible highlight elements at the given client coordinates.
   */
  getHighlightsFromPoint(x: number, y: number): HighlightElement[] {
    return getHighlightsFromPoint(x, y);
  }
}

/**
 * Replace a child `node` with `replacements`.
 *
 * nb. This is like `ChildNode.replaceWith` but it works in older browsers.
 */
function replaceWith(node: ChildNode, replacements: Node[]) {
  const parent = node.parentNode as ParentNode;
  replacements.forEach((r) => parent.insertBefore(r, node));
  node.remove();
}

/**
 * Focus or un-focus an individual SVG highlight element.
 *
 * When focusing an SVG highlight, make sure it is not obscured by other SVG
 * highlight elements. As SVG highlights are siblings, this can be accomplished
 * by putting the highlight at the end the set of highlights contained its
 * parent. SVG highlight elements are cloned instead of moved so that their
 * original stacking (nesting) order is not lost when later unfocused. A data
 * attribute is added to associate the original SVG highlight element with its
 * clone.
 */
function setSVGHighlightFocused(
  svgEl: SVGElement,
  focused: boolean,
  cryptoService: CryptoServiceInterface,
) {
  const parent = svgEl.parentNode as SVGElement;
  // This attribute allows lookup of an associated, "focused" element. It is
  // set if the highlight is already focused.
  const focusedId = svgEl.getAttribute("data-focused-id");

  const isFocused = Boolean(focusedId);
  if (isFocused === focused) {
    return;
  }

  if (focused) {
    svgEl.setAttribute(
      "data-focused-id",
      bytesToHexString(cryptoService.randomBytes(4)),
    );
    const focusedHighlight = svgEl.cloneNode() as SVGElement;
    // The cloned element will include the `data-focused-id` attribute
    // for association with its original highlight. Set additional attribute
    // to mark this as the focused clone of a highlight.
    focusedHighlight.setAttribute("data-is-focused", "data-is-focused");
    parent.append(focusedHighlight);
  } else {
    const focusedHighlight = parent.querySelector(
      `[data-focused-id="${focusedId}"][data-is-focused]`,
    );
    focusedHighlight?.remove();
    svgEl.removeAttribute("data-focused-id");
  }
}

function setHighlightsFocused(
  highlights: HighlightElement[],
  focused: boolean,
  cryptoService: CryptoServiceInterface,
) {
  highlights.forEach((h) => {
    // In PDFs the visible highlight is created by an SVG element, so the focused
    // effect is applied to that. In other documents the effect is applied to the
    // `<memex-highlight>` element.
    if (h.svgHighlight) {
      setSVGHighlightFocused(h.svgHighlight, focused, cryptoService);
    } else {
      h.classList.toggle("memex-highlight-focused", focused);
    }
  });
}

/** Class set on root element to make highlights visible. */
const showHighlightsClass = "memex-highlights-always-on";

/**
 * Get the visible highlight elements at the given client coordinates.
 */
function getHighlightsFromPoint(x: number, y: number): HighlightElement[] {
  const showHighlightsSelector = `.${showHighlightsClass}`;

  // Text highlights can be found via `elementsFromPoint`.
  const textHighlights = document
    .elementsFromPoint(x, y)
    .filter(
      (el) =>
        el.localName === "memex-highlight" &&
        el.closest(showHighlightsSelector),
    ) as HighlightElement[];

  // Shape highlights have `pointer-events: none` so users can interact with
  // the content underneath. `elementsFromPoint` therefore does not return them.
  const shapeHighlights: HighlightElement[] = [];
  for (const highlight of document.querySelectorAll(
    "memex-highlight.hypothesis-shape-highlight",
  )) {
    if (!highlight.closest(showHighlightsSelector)) {
      continue;
    }

    // Approximate the shape by its bounding rect. This works for the shapes we
    // currently support, but won't work for more complex shapes (eg.
    // arbitrary polygons) that we might introduce in future.
    const rect = highlight.getBoundingClientRect();
    if (x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom) {
      shapeHighlights.push(highlight as HighlightElement);
    }
  }

  return [...textHighlights, ...shapeHighlights];
}
