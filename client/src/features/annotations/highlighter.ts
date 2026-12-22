import classnames from "classnames";
import type { CryptoServiceInterface } from "@app/common/services/crypto";

import { bytesToHexString } from "./shared/random";
import type { ShapeAnchor } from "./types/annotator";
import type { HighlightCluster } from "./types/shared";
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

export const clusterValues: HighlightCluster[] = [
  "user-annotations",
  "user-highlights",
  "other-content",
];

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
export function getHighlightsFromPoint(
  x: number,
  y: number,
): HighlightElement[] {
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

// Subset of `DOMRect` interface
type Rect = {
  top: number;
  left: number;
  bottom: number;
  right: number;
};

/**
 * Get the bounding client rectangle of a collection in viewport coordinates.
 * Unfortunately, Chrome has issues ([1]) with Range.getBoundingClient rect or we
 * could just use that.
 *
 * [1] https://bugs.chromium.org/p/chromium/issues/detail?id=324437
 */
export function getBoundingClientRect(collection: HTMLElement[]): Rect {
  const rects = collection.map((n) => n.getBoundingClientRect() as Rect);
  return rects.reduce((acc, r) => ({
    top: Math.min(acc.top, r.top),
    left: Math.min(acc.left, r.left),
    bottom: Math.max(acc.bottom, r.bottom),
    right: Math.max(acc.right, r.right),
  }));
}

/**
 * Add metadata and manipulate ordering of all highlights in `element` to
 * allow styling of nested, clustered highlights.
 */
export function updateClusters(element: Element) {
  setNestingData(getHighlights(element));
  updateSVGHighlightOrdering(element);
}

/**
 * Is `el` a highlight element? Work around inconsistency between HTML documents
 * (`tagName` is upper-case) and XHTML documents (`tagName` is lower-case)
 */
const isHighlightElement = (el: Element): boolean =>
  el.tagName.toLowerCase() === "memex-highlight";

/**
 * Return the closest generation of HighlightElements to `element`.
 *
 * If `element` is itself a HighlightElement, return immediate children that
 * are also HighlightElements.
 *
 * Otherwise, return all HighlightElements that have no parent HighlightElement,
 * i.e. the outermost highlights within `element`.
 */
function getHighlights(element: Element) {
  let highlights;
  if (isHighlightElement(element)) {
    highlights = Array.from(element.children).filter(isHighlightElement);
  } else {
    highlights = Array.from(
      element.getElementsByTagName("memex-highlight"),
    ).filter(
      (highlight) =>
        !highlight.parentElement ||
        !isHighlightElement(highlight.parentElement),
    );
  }
  return highlights as HighlightElement[];
}

/**
 * Get all of the SVG highlights within `root`, grouped by layer. A PDF
 * document may have multiple layers of SVG highlights, typically one per page.
 *
 * @return a Map of layer Elements to all SVG highlights within that
 *   layer Element
 */
function getSVGHighlights(root?: Element): Map<Element, HighlightElement[]> {
  const svgHighlights: Map<Element, HighlightElement[]> = new Map();

  for (const layer of (root ?? document).getElementsByClassName(
    "memex-highlight-layer",
  )) {
    svgHighlights.set(
      layer,
      Array.from(
        layer.querySelectorAll(".hypothesis-svg-highlight"),
      ) as HighlightElement[],
    );
  }

  return svgHighlights;
}

/**
 * Walk a tree of <memex-highlight> elements, adding `data-nesting-level`
 * and `data-cluster-level` data attributes to <memex-highlight>s and
 * their associated SVG highlight (<rect>) elements.
 *
 * - `data-nesting-level` - generational depth of the applicable
 *   `<memex-highlight>` relative to outermost `<memex-highlight>`.
 * - `data-cluster-level` - number of `<memex-highlight>` generations
 *   since the cluster value changed.
 *
 * @param highlightEls - A collection of sibling <memex-highlight>
 * elements
 * @param parentCluster - The cluster value of the parent highlight to
 * `highlightEls`, if any
 * @param nestingLevel - The nesting "level", relative to the outermost
 * <memex-highlight> element (0-based)
 * @param parentClusterLevel - The parent's nesting depth, per its cluster
 * value (`parentCluster`). i.e. How many levels since the cluster value
 * changed? This allows for nested styling of highlights of the same cluster
 * value.
 */
function setNestingData(
  highlightEls: HighlightElement[],
  parentCluster = "",
  nestingLevel = 0,
  parentClusterLevel = 0,
) {
  for (const hEl of highlightEls) {
    const elCluster =
      clusterValues.find((cv) => hEl.classList.contains(cv)) ?? "other-content";

    const elClusterLevel =
      parentCluster && elCluster === parentCluster ? parentClusterLevel + 1 : 0;

    hEl.setAttribute("data-nesting-level", `${nestingLevel}`);
    hEl.setAttribute("data-cluster-level", `${elClusterLevel}`);

    if (hEl.svgHighlight) {
      hEl.svgHighlight.setAttribute("data-nesting-level", `${nestingLevel}`);
      hEl.svgHighlight.setAttribute("data-cluster-level", `${elClusterLevel}`);
    }

    setNestingData(
      getHighlights(hEl),
      elCluster /* parentCluster */,
      nestingLevel + 1 /* nestingLevel */,
      elClusterLevel /* parentClusterLevel */,
    );
  }
}

/**
 * Get the highlight nesting level of `el`. This is typically set with the
 * `data-nesting-level` attribute on highlight elements. Focused SVG highlight
 * elements should always have the highest nesting level — they should always
 * come last when sorted, so as not to be obscured by any other highlights.
 * These elements are indicated by the presence of the `data-is-focused`
 * attribute.
 */
function nestingLevel(el: Element): number {
  if (el.getAttribute("data-is-focused")) {
    return Number.MAX_SAFE_INTEGER;
  }
  return parseInt(el.getAttribute("data-nesting-level") ?? "0", 10);
}

/**
 * Ensure that SVG <rect> elements are ordered correctly: inner (nested)
 * highlights should be visible on top of outer highlights.
 *
 * All SVG <rect>s drawn for a PDF page are siblings. To ensure that the
 * <rect>s associated with outer highlights don't show up on top of (and thus
 * obscure) nested highlights, order the <rects> by their `data-nesting-level`
 * value if they are not already.
 */
function updateSVGHighlightOrdering(element: Element) {
  for (const [layer, layerHighlights] of getSVGHighlights(element)) {
    const correctlyOrdered = layerHighlights.every((svgEl, idx, allEls) => {
      if (idx === 0) {
        return true;
      }
      return nestingLevel(svgEl) >= nestingLevel(allEls[idx - 1]);
    });

    if (!correctlyOrdered) {
      layerHighlights.sort((a, b) => nestingLevel(a) - nestingLevel(b));
      layer.replaceChildren(...layerHighlights);
    }
  }
}
