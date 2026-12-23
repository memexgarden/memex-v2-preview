import { clamp } from "./animator-utils";
import type { HighlightAnimatorStyle } from "./export";
import {
  collectRangeTextSegments,
  type HighlightAnimatorSelection,
} from "./frame-selection";

export const LIVE_PREVIEW_OVERLAY_ID = "memex-highlight-animator-live-preview";

export const LIVE_PREVIEW_STYLE_ID =
  "memex-highlight-animator-live-preview-style";

export const LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME =
  "memex-highlight-animator-text-preview";

const livePreviewDomRestores = new WeakMap<Document, () => void>();

type HighlightRegistry = {
  set: (name: string, highlight: object) => void;
  delete: (name: string) => void;
};

type CssWithHighlights = {
  highlights?: HighlightRegistry;
};

type HighlightConstructor = new (...ranges: Range[]) => object;

type WindowWithCustomHighlights = Window & {
  CSS?: CssWithHighlights;
  Highlight?: HighlightConstructor;
};

export function removeLivePreviewOverlay(frameDocument: Document): void {
  livePreviewDomRestores.get(frameDocument)?.();
  livePreviewDomRestores.delete(frameDocument);
  frameDocument.getElementById(LIVE_PREVIEW_OVERLAY_ID)?.remove();
  frameDocument.getElementById(LIVE_PREVIEW_STYLE_ID)?.remove();
  (
    frameDocument.defaultView as WindowWithCustomHighlights | null
  )?.CSS?.highlights?.delete(LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME);
}

export function applyLivePreviewTextHighlight(params: {
  frameDocument: Document;
  selection: HighlightAnimatorSelection;
  color: string;
  durationMs: number;
  textColor?: string;
}): void {
  const frameWindow = params.frameDocument
    .defaultView as WindowWithCustomHighlights | null;
  const cssWithHighlights = frameWindow?.CSS;
  const highlightConstructor = frameWindow?.Highlight;
  if (
    !cssWithHighlights?.highlights ||
    !highlightConstructor ||
    !frameWindow ||
    !params.selection.range
  ) {
    return;
  }
  cssWithHighlights.highlights.delete(LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME);
  const sourceRange = params.selection.range.cloneRange();
  const selectedTextLength = sourceRange.toString().length;
  const startedAt = frameWindow.performance.now();
  const collectTextSegments = () => {
    const root = sourceRange.commonAncestorContainer;
    const walker = params.frameDocument.createTreeWalker(
      root.nodeType === Node.TEXT_NODE
        ? (root.parentNode ?? params.frameDocument.body)
        : root,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode: (node) => {
          try {
            return sourceRange.intersectsNode(node)
              ? NodeFilter.FILTER_ACCEPT
              : NodeFilter.FILTER_REJECT;
          } catch {
            return NodeFilter.FILTER_REJECT;
          }
        },
      },
    );
    const segments: Array<{
      node: Text;
      startOffset: number;
      endOffset: number;
      length: number;
    }> = [];
    let node = walker.nextNode();
    while (node) {
      const textNode = node as Text;
      const startOffset =
        textNode === sourceRange.startContainer ? sourceRange.startOffset : 0;
      const endOffset =
        textNode === sourceRange.endContainer
          ? sourceRange.endOffset
          : textNode.length;
      const length = Math.max(0, endOffset - startOffset);
      if (length > 0) {
        segments.push({
          node: textNode,
          startOffset,
          endOffset,
          length,
        });
      }
      node = walker.nextNode();
    }
    return segments;
  };
  const textSegments = collectTextSegments();
  if (selectedTextLength <= 0 || textSegments.length === 0) {
    return;
  }
  const updateHighlight = (timestamp: number) => {
    if (!params.frameDocument.getElementById(LIVE_PREVIEW_OVERLAY_ID)) {
      cssWithHighlights.highlights?.delete(LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME);
      return;
    }
    const progress = clamp((timestamp - startedAt) / params.durationMs, 0, 1);
    const visibleCharacters = Math.round(selectedTextLength * progress);
    if (visibleCharacters <= 0) {
      cssWithHighlights.highlights?.delete(LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME);
    } else {
      const highlightRange = sourceRange.cloneRange();
      let remainingCharacters = visibleCharacters;
      let endNode = textSegments[0].node;
      let endOffset = textSegments[0].startOffset;
      for (const segment of textSegments) {
        if (remainingCharacters <= segment.length) {
          endNode = segment.node;
          endOffset = segment.startOffset + remainingCharacters;
          break;
        }
        remainingCharacters -= segment.length;
        endNode = segment.node;
        endOffset = segment.endOffset;
      }
      highlightRange.setEnd(endNode, endOffset);
      cssWithHighlights.highlights?.set(
        LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME,
        new highlightConstructor(highlightRange),
      );
    }
    if (progress < 1) {
      frameWindow.requestAnimationFrame(updateHighlight);
    }
  };
  frameWindow.requestAnimationFrame(updateHighlight);
}

export function createDomBackedRangePreview(params: {
  frameDocument: Document;
  selection: HighlightAnimatorSelection;
  color: string;
  textColor: string;
  style: HighlightAnimatorStyle;
  durationMs: number;
  mode: "inline" | "layered";
}): HighlightAnimatorSelection | null {
  if (!params.selection.range) {
    return null;
  }
  const range = params.selection.range.cloneRange();
  const segments = collectRangeTextSegments(range);
  if (segments.length === 0) {
    return null;
  }
  const timedSegments = segments.map((segment) => ({
    ...segment,
    length: Math.max(0, segment.endOffset - segment.startOffset),
  }));
  const totalSelectedCharacters = timedSegments.reduce(
    (sum, segment) => sum + segment.length,
    0,
  );
  let elapsedMs = 0;
  const segmentTimings = timedSegments.map((segment) => {
    const durationMs =
      totalSelectedCharacters > 0
        ? Math.max(
            120,
            (params.durationMs * segment.length) / totalSelectedCharacters,
          )
        : params.durationMs;
    const timing = {
      delayMs: elapsedMs,
      durationMs,
    };
    elapsedMs += durationMs;
    return timing;
  });
  const wrappers: HTMLElement[] = [];
  const selectedTextNodes: Text[] = [];
  try {
    for (
      let segmentIndex = timedSegments.length - 1;
      segmentIndex >= 0;
      segmentIndex -= 1
    ) {
      const segment = timedSegments[segmentIndex];
      const timing = segmentTimings[segmentIndex];
      let selectedNode = segment.node;
      if (segment.endOffset < selectedNode.length) {
        selectedNode.splitText(segment.endOffset);
      }
      if (segment.startOffset > 0) {
        selectedNode = selectedNode.splitText(segment.startOffset);
      }
      const wrapper = params.frameDocument.createElement("span");
      const background = params.frameDocument.createElement("span");
      const text = params.frameDocument.createElement("span");
      wrapper.className = `memex-highlight-animator-dom-wrap memex-highlight-animator-dom-${params.mode} memex-highlight-animator-dom-${params.style}`;
      wrapper.style.setProperty("--ha-color", params.color);
      wrapper.style.setProperty("--ha-text-color", params.textColor);
      wrapper.style.setProperty(
        "--ha-delay",
        `${params.mode === "inline" ? timing.delayMs : 0}ms`,
      );
      wrapper.style.setProperty(
        "--ha-duration",
        `${params.mode === "inline" ? timing.durationMs : params.durationMs}ms`,
      );
      background.className = "memex-highlight-animator-dom-bg";
      text.className = "memex-highlight-animator-dom-text";
      selectedNode.parentNode?.insertBefore(wrapper, selectedNode);
      text.append(selectedNode);
      wrapper.append(background, text);
      wrappers.unshift(wrapper);
      selectedTextNodes.unshift(selectedNode);
    }
    livePreviewDomRestores.set(params.frameDocument, () => {
      for (const wrapper of wrappers) {
        const parent = wrapper.parentNode;
        if (!parent) {
          continue;
        }
        const text = wrapper.querySelector(
          ".memex-highlight-animator-dom-text",
        );
        if (text) {
          for (
            let child = text.firstChild;
            child != null;
            child = text.firstChild
          ) {
            parent.insertBefore(child, wrapper);
          }
        }
        wrapper.remove();
        parent.normalize();
      }
    });
    const syntheticRange = params.frameDocument.createRange();
    const firstTextNode = selectedTextNodes[0];
    const lastTextNode = selectedTextNodes[selectedTextNodes.length - 1];
    syntheticRange.setStart(firstTextNode, 0);
    syntheticRange.setEnd(lastTextNode, lastTextNode.length);
    return {
      text: params.selection.text,
      rects: wrappers.flatMap((wrapper) =>
        Array.from(wrapper.getClientRects())
          .filter((rect) => rect.width > 0 && rect.height > 0)
          .map((rect) => ({
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
          })),
      ),
      range: syntheticRange,
    };
  } catch {
    livePreviewDomRestores.get(params.frameDocument)?.();
    livePreviewDomRestores.delete(params.frameDocument);
    return null;
  }
}

function getDomPreviewTiming(
  frameWindow: Window,
  element: Element,
  fallbackDurationMs: number,
): {
  delay: number;
  duration: number;
} {
  const style = frameWindow.getComputedStyle(element);
  const delay = Number.parseFloat(style.getPropertyValue("--ha-delay"));
  const duration = Number.parseFloat(style.getPropertyValue("--ha-duration"));
  return {
    delay: Number.isFinite(delay) ? delay : 0,
    duration: Number.isFinite(duration) ? duration : fallbackDurationMs,
  };
}

export function playDomBackedRangePreviewAnimation(params: {
  frameDocument: Document;
  frameWindow: Window;
  durationMs: number;
  textColor: string;
}): void {
  params.frameWindow.requestAnimationFrame(() => {
    params.frameDocument
      .querySelectorAll<HTMLElement>(
        ".memex-highlight-animator-dom-layered .memex-highlight-animator-dom-bg",
      )
      .forEach((background) => {
        const wrapper = background.closest(
          ".memex-highlight-animator-dom-wrap",
        );
        const timing = getDomPreviewTiming(
          params.frameWindow,
          wrapper ?? background,
          params.durationMs,
        );
        background.animate(
          [
            {
              clipPath: "inset(0 100% 0 0)",
            },
            {
              clipPath: "inset(0 0 0 0)",
            },
          ],
          {
            ...timing,
            easing: "linear",
            fill: "forwards",
          },
        );
      });
    params.frameDocument
      .querySelectorAll<HTMLElement>(".memex-highlight-animator-dom-inline")
      .forEach((wrapper) => {
        const timing = getDomPreviewTiming(
          params.frameWindow,
          wrapper,
          params.durationMs,
        );
        const style = params.frameWindow.getComputedStyle(wrapper);
        const startSize =
          style.getPropertyValue("--ha-bg-size-start").trim() || "0 100%";
        const targetSize =
          style.getPropertyValue("--ha-bg-size-target").trim() || "100% 100%";
        wrapper.animate(
          [
            {
              backgroundSize: startSize,
            },
            {
              backgroundSize: targetSize,
            },
          ],
          {
            ...timing,
            easing: "linear",
            fill: "forwards",
          },
        );
      });
    params.frameDocument
      .querySelectorAll<HTMLElement>(
        ".memex-highlight-animator-dom-cursor-select .memex-highlight-animator-dom-text",
      )
      .forEach((text) => {
        const wrapper = text.closest(".memex-highlight-animator-dom-wrap");
        const timing = getDomPreviewTiming(
          params.frameWindow,
          wrapper ?? text,
          params.durationMs,
        );
        const currentColor = params.frameWindow.getComputedStyle(text).color;
        text.animate(
          [
            {
              color: currentColor,
            },
            {
              color: params.textColor,
            },
          ],
          {
            ...timing,
            easing: "steps(1, end)",
            fill: "forwards",
          },
        );
      });
  });
}
