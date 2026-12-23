import type { MarkupLayerMode } from "./animator-types";
import type { HighlightAnimatorStyle } from "./export";
import {
  getFrameCropRect,
  selectionRectIntersectsCrop,
  type HighlightAnimatorRect,
  type HighlightAnimatorSelection,
} from "./frame-selection";
import {
  applyLivePreviewTextHighlight,
  createDomBackedRangePreview,
  LIVE_PREVIEW_OVERLAY_ID,
  LIVE_PREVIEW_STYLE_ID,
  LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME,
  playDomBackedRangePreviewAnimation,
  removeLivePreviewOverlay,
} from "./live-preview-dom";

function createPreviewSegment(params: {
  frameDocument: Document;
  rect: HighlightAnimatorRect;
  color: string;
  style: HighlightAnimatorStyle;
  delayMs: number;
  durationMs: number;
}): {
  element: HTMLElement;
  cursor?: HTMLElement;
} {
  const { frameDocument, rect, style } = params;
  const paddingX =
    style === "text-marker"
      ? Math.max(8, rect.height * 0.38)
      : Math.max(3, rect.height * 0.16);
  const paddingY = Math.max(2, rect.height * 0.12);
  const element = frameDocument.createElement("div");
  element.className = `memex-highlight-animator-segment memex-highlight-animator-${style}`;
  element.style.setProperty("--ha-color", params.color);
  element.style.setProperty("--ha-delay", `${params.delayMs}ms`);
  element.style.setProperty("--ha-duration", `${params.durationMs}ms`);
  if (style === "chalk-underline") {
    element.style.left = `${rect.x}px`;
    element.style.top = `${rect.y + rect.height + paddingY}px`;
    element.style.width = `${rect.width}px`;
    element.style.height = `${Math.max(6, rect.height * 0.22)}px`;
  } else {
    element.style.left = `${rect.x - paddingX}px`;
    element.style.top = `${rect.y - paddingY}px`;
    element.style.width = `${rect.width + paddingX * 2}px`;
    element.style.height = `${rect.height + paddingY * 2}px`;
  }
  if (style === "wiggly-marker") {
    const markerWidth = rect.width + paddingX * 2;
    const markerHeight = rect.height + paddingY * 2;
    const svg = frameDocument.createElementNS(
      "http://www.w3.org/2000/svg",
      "svg",
    );
    const buildScribblePath = (seed: number): string => {
      const points: string[] = [];
      const step = 7;
      const amplitude = Math.max(4, markerHeight * 0.28);
      for (let offset = 0; offset <= markerWidth + step; offset += step) {
        const direction = Math.floor((offset + seed) / step) % 2;
        const sharpSwing = direction === 0 ? -amplitude : amplitude;
        const jitter =
          Math.sin((rect.x + offset + seed) * 0.91) * amplitude * 0.32 +
          Math.sin((rect.y + offset + seed) * 0.37) * amplitude * 0.22;
        const y = markerHeight * 0.54 + sharpSwing + jitter;
        points.push(
          `${offset === 0 ? "M" : "L"} ${Math.min(offset, markerWidth)} ${y}`,
        );
      }
      return points.join(" ");
    };
    svg.setAttribute("viewBox", `0 0 ${markerWidth} ${markerHeight}`);
    svg.setAttribute("preserveAspectRatio", "none");
    [0, 5, 11].forEach((seed, index) => {
      const path = frameDocument.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      path.setAttribute("d", buildScribblePath(seed));
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", params.color);
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute(
        "stroke-width",
        `${Math.max(3, markerHeight * (0.18 + index * 0.04))}`,
      );
      path.setAttribute("opacity", `${0.42 - index * 0.08}`);
      svg.append(path);
    });
    element.append(svg);
  }
  if (style === "cursor-select") {
    const cursor = frameDocument.createElement("div");
    cursor.className = "memex-highlight-animator-cursor";
    cursor.style.setProperty("--ha-cursor-distance", `${rect.width}px`);
    cursor.style.setProperty("--ha-delay", `${params.delayMs}ms`);
    cursor.style.setProperty("--ha-duration", `${params.durationMs}ms`);
    cursor.style.left = `${rect.x}px`;
    cursor.style.top = `${rect.y - paddingY - 2}px`;
    cursor.style.height = `${rect.height + paddingY * 2 + 4}px`;
    element.append(cursor);
    return {
      element,
      cursor,
    };
  }
  return {
    element,
  };
}

export function renderLivePreviewOverlay(params: {
  iframe: HTMLIFrameElement;
  crop: ReturnType<typeof getFrameCropRect>;
  selection: HighlightAnimatorSelection;
  color: string;
  textColor: string;
  style: HighlightAnimatorStyle;
  layerMode: MarkupLayerMode;
  durationMs: number;
}): {
  selection?: HighlightAnimatorSelection;
  success: boolean;
} {
  const frameDocument = params.iframe.contentDocument;
  if (!frameDocument?.body) {
    return {
      success: false,
    };
  }
  removeLivePreviewOverlay(frameDocument);
  const rects = params.selection.rects.filter((rect) =>
    selectionRectIntersectsCrop(rect, params.crop),
  );
  if (!params.selection.text || rects.length === 0) {
    return {
      success: false,
    };
  }
  const shouldUseDomBackedPreview = params.layerMode === "behind-text";
  const shouldUseTextHighlight = false;
  if (shouldUseTextHighlight) {
    applyLivePreviewTextHighlight({
      frameDocument,
      selection: params.selection,
      color: params.color,
      durationMs: params.durationMs,
      textColor: params.textColor,
    });
  }
  const styleElement = frameDocument.createElement("style");
  styleElement.id = LIVE_PREVIEW_STYLE_ID;
  styleElement.textContent = `
        ${
          shouldUseTextHighlight
            ? `::highlight(${LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME}) {
                    background-color: ${params.color};
                    color: ${params.textColor};
                }`
            : ""
        }

        #${LIVE_PREVIEW_OVERLAY_ID} {
            position: fixed;
            inset: 0;
            z-index: 2147483647;
            pointer-events: none;
            overflow: hidden;
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-segment {
            position: fixed;
            box-sizing: border-box;
            transform-origin: left center;
            clip-path: inset(0 100% 0 0);
            will-change: clip-path;
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-text-marker {
            border-radius: 999px 38% 999px 44%;
            background:
                linear-gradient(95deg, transparent 0 4%, var(--ha-color) 4% 96%, transparent 96% 100%),
                repeating-linear-gradient(
                    -7deg,
                    transparent 0 7px,
                    color-mix(in srgb, var(--ha-color) 78%, transparent) 7px 14px
                );
            mix-blend-mode: multiply;
            opacity: 0.42;
            transform: rotate(-0.7deg);
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-cursor-select {
            border-radius: 3px;
            background: var(--ha-color);
            opacity: 0.32;
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-chalk-underline {
            border-bottom: max(3px, 0.42em) solid var(--ha-color);
            border-radius: 999px;
            opacity: 0.86;
            transform: rotate(-0.6deg);
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-wiggly-marker {
            overflow: visible;
            opacity: 0.58;
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-wiggly-marker svg {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            overflow: visible;
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-cursor {
            position: fixed;
            width: 2px;
            background: ${getComputedStyle(document.documentElement).getPropertyValue("--foreground")};
            opacity: 0;
        }

        .memex-highlight-animator-dom-wrap {
            box-decoration-break: clone;
            -webkit-box-decoration-break: clone;
        }

        .memex-highlight-animator-dom-layered {
            position: relative;
            isolation: isolate;
            padding: 0 0.22em;
            margin: 0 -0.22em;
        }

        .memex-highlight-animator-dom-layered .memex-highlight-animator-dom-bg {
            position: absolute;
            z-index: 0;
            pointer-events: none;
            inset: 8% -0.12em 6%;
            transform-origin: left center;
            clip-path: inset(0 100% 0 0);
        }

        .memex-highlight-animator-dom-layered .memex-highlight-animator-dom-text {
            position: relative;
            z-index: 1;
        }

        .memex-highlight-animator-dom-layered.memex-highlight-animator-dom-text-marker .memex-highlight-animator-dom-bg {
            border-radius: 999px 38% 999px 44%;
            background:
                linear-gradient(95deg, transparent 0 4%, var(--ha-color) 4% 96%, transparent 96% 100%),
                repeating-linear-gradient(
                    -7deg,
                    transparent 0 7px,
                    color-mix(in srgb, var(--ha-color) 78%, transparent) 7px 14px
                );
            opacity: 0.68;
            transform: rotate(-0.7deg);
        }

        .memex-highlight-animator-dom-layered.memex-highlight-animator-dom-cursor-select .memex-highlight-animator-dom-bg {
            border-radius: 3px;
            background: var(--ha-color);
            opacity: 0.34;
        }

        .memex-highlight-animator-dom-layered.memex-highlight-animator-dom-chalk-underline .memex-highlight-animator-dom-bg {
            inset: auto 0.02em -0.08em 0.02em;
            height: max(0.18em, 3px);
            border-radius: 999px;
            background: var(--ha-color);
            opacity: 0.86;
            transform: rotate(-0.6deg);
        }

        .memex-highlight-animator-dom-layered.memex-highlight-animator-dom-wiggly-marker .memex-highlight-animator-dom-bg {
            inset: 8% -0.12em 4%;
            border-radius: 999px 42% 999px 45%;
            background:
                radial-gradient(
                    70% 48% at 18% 58%,
                    color-mix(in srgb, var(--ha-color) 44%, transparent) 0 58%,
                    transparent 62%
                ),
                radial-gradient(
                    72% 44% at 64% 43%,
                    color-mix(in srgb, var(--ha-color) 36%, transparent) 0 56%,
                    transparent 61%
                ),
                repeating-linear-gradient(
                    108deg,
                    transparent 0 5px,
                    color-mix(in srgb, var(--ha-color) 34%, transparent) 5px 9px,
                    transparent 9px 14px
                );
            opacity: 0.7;
        }

        .memex-highlight-animator-dom-inline {
            background-position: left center;
            background-repeat: no-repeat;
            background-size: var(--ha-bg-size-start, 0 100%);
            padding: 0 var(--ha-inline-padding, 0.22em);
            margin: 0 calc(var(--ha-inline-padding, 0.22em) * -1);
        }

        .memex-highlight-animator-dom-inline .memex-highlight-animator-dom-bg {
            display: none;
        }

        .memex-highlight-animator-dom-inline .memex-highlight-animator-dom-text {
            position: relative;
        }

        .memex-highlight-animator-dom-inline.memex-highlight-animator-dom-text-marker {
            --ha-inline-padding: 0.34em;
            --ha-bg-size-start: 0 100%, 0 100%;
            --ha-bg-size-target: 100% 100%, 100% 100%;
            border-radius: 999px 38% 999px 44%;
            background-image:
                linear-gradient(
                    95deg,
                    transparent 0 4%,
                    color-mix(in srgb, var(--ha-color) 58%, transparent) 4% 96%,
                    transparent 96% 100%
                ),
                repeating-linear-gradient(
                    -7deg,
                    transparent 0 7px,
                    color-mix(in srgb, var(--ha-color) 42%, transparent) 7px 14px
                );
        }

        .memex-highlight-animator-dom-inline.memex-highlight-animator-dom-cursor-select {
            --ha-bg-size-target: 100% 100%;
            border-radius: 3px;
            background-image: linear-gradient(
                color-mix(in srgb, var(--ha-color) 34%, transparent),
                color-mix(in srgb, var(--ha-color) 34%, transparent)
            );
        }

        .memex-highlight-animator-dom-inline.memex-highlight-animator-dom-chalk-underline {
            --ha-inline-padding: 0.04em;
            --ha-bg-size-start: 0 max(0.18em, 3px);
            --ha-bg-size-target: 100% max(0.18em, 3px);
            background-image: linear-gradient(var(--ha-color), var(--ha-color));
            background-position: left 94%;
        }

        .memex-highlight-animator-dom-inline.memex-highlight-animator-dom-wiggly-marker {
            --ha-inline-padding: 0.26em;
            --ha-bg-size-start: 0 100%, 0 100%, 0 100%;
            --ha-bg-size-target: 100% 100%, 100% 100%, 100% 100%;
            background-image:
                radial-gradient(
                    70% 48% at 18% 58%,
                    color-mix(in srgb, var(--ha-color) 44%, transparent) 0 58%,
                    transparent 62%
                ),
                radial-gradient(
                    72% 44% at 64% 43%,
                    color-mix(in srgb, var(--ha-color) 36%, transparent) 0 56%,
                    transparent 61%
                ),
                repeating-linear-gradient(
                    108deg,
                    transparent 0 5px,
                    color-mix(in srgb, var(--ha-color) 34%, transparent) 5px 9px,
                    transparent 9px 14px
                );
        }

    `;
  const overlay = frameDocument.createElement("div");
  overlay.id = LIVE_PREVIEW_OVERLAY_ID;
  const totalWidth = rects.reduce((sum, rect) => sum + rect.width, 0);
  let elapsedMs = 0;
  const animations: Array<{
    element: HTMLElement;
    cursor?: HTMLElement;
    delayMs: number;
    durationMs: number;
    width: number;
  }> = [];
  frameDocument.head.append(styleElement);
  if (shouldUseDomBackedPreview) {
    const syntheticSelection = createDomBackedRangePreview({
      frameDocument,
      selection: params.selection,
      color: params.color,
      textColor: params.textColor,
      style: params.style,
      durationMs: params.durationMs,
      mode: rects.length === 1 ? "layered" : "inline",
    });
    if (!syntheticSelection) {
      styleElement.remove();
      return {
        success: false,
      };
    }
    frameDocument.body.append(overlay);
    if (params.iframe.contentWindow) {
      playDomBackedRangePreviewAnimation({
        frameDocument,
        frameWindow: params.iframe.contentWindow,
        durationMs: params.durationMs,
        textColor: params.textColor,
      });
    }
    return {
      selection: syntheticSelection,
      success: true,
    };
  }
  for (const rect of rects) {
    const rectDurationMs =
      totalWidth > 0
        ? Math.max(120, (params.durationMs * rect.width) / totalWidth)
        : params.durationMs;
    const previewSegment = createPreviewSegment({
      frameDocument,
      rect,
      color: params.color,
      style: params.style,
      delayMs: elapsedMs,
      durationMs: rectDurationMs,
    });
    overlay.append(previewSegment.element);
    animations.push({
      ...previewSegment,
      delayMs: elapsedMs,
      durationMs: rectDurationMs,
      width: rect.width,
    });
    elapsedMs += rectDurationMs;
  }
  frameDocument.body.append(overlay);
  void overlay.offsetWidth;
  params.iframe.contentWindow?.requestAnimationFrame(() => {
    animations.forEach((animation) => {
      animation.element.animate(
        [
          {
            clipPath: "inset(0 100% 0 0)",
          },
          {
            clipPath: "inset(0 0 0 0)",
          },
        ],
        {
          delay: animation.delayMs,
          duration: animation.durationMs,
          easing: "linear",
          fill: "forwards",
        },
      );
      animation.cursor?.animate(
        [
          {
            opacity: 1,
            transform: "translateX(0)",
          },
          {
            opacity: 1,
            transform: `translateX(${animation.width}px)`,
            offset: 0.96,
          },
          {
            opacity: 0,
            transform: `translateX(${animation.width}px)`,
          },
        ],
        {
          delay: animation.delayMs,
          duration: animation.durationMs,
          easing: "linear",
          fill: "forwards",
        },
      );
    });
  });
  return {
    success: true,
  };
}
