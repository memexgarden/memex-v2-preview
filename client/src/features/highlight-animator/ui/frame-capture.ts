import { Effect } from "effect";
import type { HighlightProxyServiceInterface } from "../services/types";
import { loadImage } from "../utils/load-image";
import { inlineCloneResourcesForCanvasExport } from "./frame-resources";
import {
  cloneHighlightAnimatorSelection,
  getDocumentSelection,
  getFrameCropRect,
  rectIntersectsCrop,
  type HighlightAnimatorFrameCapture,
  type HighlightAnimatorSelection,
} from "./frame-selection";

function isVisibleStyle(style: CSSStyleDeclaration): boolean {
  return (
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    Number(style.opacity || "1") > 0
  );
}

function isTransparentColor(value: string): boolean {
  return (
    !value ||
    value === "transparent" ||
    /^rgba\([^,]+,[^,]+,[^,]+,\s*0\s*\)$/i.test(value) ||
    /^hsla\([^,]+,[^,]+,[^,]+,\s*0\s*\)$/i.test(value)
  );
}

function getCanvasSafeFont(style: CSSStyleDeclaration): string {
  return (
    style.font ||
    `${style.fontStyle} ${style.fontVariant} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  );
}

function renderSafeDomCanvas(params: {
  frameDocument: Document;
  crop: ReturnType<typeof getFrameCropRect>;
  output: {
    width: number;
    height: number;
  };
}): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = params.output.width;
  canvas.height = params.output.height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas rendering is not available.");
  }
  const scaleX = params.output.width / params.crop.width;
  const scaleY = params.output.height / params.crop.height;
  context.fillStyle = getComputedStyle(
    document.documentElement,
  ).getPropertyValue("--background");
  context.fillRect(0, 0, params.output.width, params.output.height);
  context.save();
  context.scale(scaleX, scaleY);
  context.translate(-params.crop.x, -params.crop.y);
  const elements = Array.from(
    params.frameDocument.body?.querySelectorAll<HTMLElement>("*") ?? [],
  );
  for (const element of elements) {
    const style = params.frameDocument.defaultView?.getComputedStyle(element);
    if (!style || !isVisibleStyle(style)) {
      continue;
    }
    if (!isTransparentColor(style.backgroundColor)) {
      context.fillStyle = style.backgroundColor;
      Array.from(element.getClientRects()).forEach((rect) => {
        if (rectIntersectsCrop(rect, params.crop)) {
          context.fillRect(rect.x, rect.y, rect.width, rect.height);
        }
      });
    }
  }
  const walker = params.frameDocument.createTreeWalker(
    params.frameDocument.body ?? params.frameDocument.documentElement,
    NodeFilter.SHOW_TEXT,
  );
  const range = params.frameDocument.createRange();
  let textNode = walker.nextNode();
  while (textNode) {
    const text = textNode.textContent ?? "";
    const parentElement = textNode.parentElement;
    const style = parentElement
      ? params.frameDocument.defaultView?.getComputedStyle(parentElement)
      : null;
    if (style && isVisibleStyle(style) && text.trim()) {
      context.fillStyle =
        style.color ||
        getComputedStyle(document.documentElement).getPropertyValue(
          "--foreground",
        );
      context.font = getCanvasSafeFont(style);
      context.textBaseline = "alphabetic";
      for (const match of text.matchAll(/\S+/g)) {
        const word = match[0];
        const start = match.index ?? 0;
        range.setStart(textNode, start);
        range.setEnd(textNode, start + word.length);
        Array.from(range.getClientRects()).forEach((rect) => {
          if (rectIntersectsCrop(rect, params.crop)) {
            context.fillText(word, rect.x, rect.y + rect.height * 0.82);
          }
        });
      }
    }
    textNode = walker.nextNode();
  }
  range.detach();
  context.restore();
  return canvas;
}

function serializeFrameDocumentToSvg(params: {
  frameDocument: Document;
  frameWindow: Window;
  crop: ReturnType<typeof getFrameCropRect>;
  output: {
    width: number;
    height: number;
  };
  proxy: HighlightProxyServiceInterface;
}): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const { frameDocument, frameWindow, crop, output } = params;
    const documentWidth = Math.max(
      frameDocument.documentElement.scrollWidth,
      frameDocument.body?.scrollWidth ?? 0,
      frameWindow.innerWidth,
    );
    const documentHeight = Math.max(
      frameDocument.documentElement.scrollHeight,
      frameDocument.body?.scrollHeight ?? 0,
      frameWindow.innerHeight,
    );
    const clone = frameDocument.documentElement.cloneNode(true) as HTMLElement;
    if (!clone.querySelector("base[href]")) {
      const base = frameDocument.createElement("base");
      base.href = frameDocument.baseURI || frameDocument.location.href;
      clone.querySelector("head")?.prepend(base);
    }
    const baseUrl = frameDocument.baseURI || frameDocument.location.href;
    const cropDocumentX = frameWindow.scrollX + crop.x;
    const cropDocumentY = frameWindow.scrollY + crop.y;
    yield* inlineCloneResourcesForCanvasExport(clone, baseUrl, params.proxy);
    const serializedDocument = new XMLSerializer().serializeToString(clone);
    const scaleX = output.width / crop.width;
    const scaleY = output.height / crop.height;
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${output.width}" height="${output.height}" viewBox="0 0 ${output.width} ${output.height}">
  <foreignObject width="${documentWidth}" height="${documentHeight}" transform="scale(${scaleX} ${scaleY}) translate(${-cropDocumentX} ${-cropDocumentY})">
    ${serializedDocument}
  </foreignObject>
</svg>`;
  });
}

function renderSvgToCanvas(params: {
  svg: string;
  output: {
    width: number;
    height: number;
  };
}): Effect.Effect<HTMLCanvasElement, Error> {
  return Effect.acquireUseRelease(
    Effect.sync(() =>
      URL.createObjectURL(
        new Blob([params.svg], {
          type: "image/svg+xml;charset=utf-8",
        }),
      ),
    ),
    (svgUrl) =>
      loadImage({
        src: svgUrl,
        errorMessage: "Could not render page frame.",
      }).pipe(
        Effect.map((image) => {
          const canvas = document.createElement("canvas");
          canvas.width = params.output.width;
          canvas.height = params.output.height;
          const context = canvas.getContext("2d");
          if (!context) {
            throw new Error("Canvas rendering is not available.");
          }
          context.fillStyle = getComputedStyle(
            document.documentElement,
          ).getPropertyValue("--background");
          context.fillRect(0, 0, params.output.width, params.output.height);
          context.drawImage(
            image,
            0,
            0,
            params.output.width,
            params.output.height,
          );
          return canvas;
        }),
      ),
    (svgUrl) => Effect.sync(() => URL.revokeObjectURL(svgUrl)),
  );
}

/** Gives null when the page of the iframe is not reachable. */
export function captureFrameFromSameOriginIframe(params: {
  iframe: HTMLIFrameElement;
  crop: ReturnType<typeof getFrameCropRect>;
  output: {
    width: number;
    height: number;
  };
  fallbackSelection: HighlightAnimatorSelection;
  proxy: HighlightProxyServiceInterface;
}): Effect.Effect<HighlightAnimatorFrameCapture | null, unknown> {
  return Effect.gen(function* () {
    let frameDocument: Document | null = null;
    let frameWindow: Window | null = null;
    try {
      frameDocument = params.iframe.contentDocument;
      frameWindow = params.iframe.contentWindow;
      // Force a same-origin access check while still inside the try block.
      void frameDocument?.documentElement;
    } catch {
      return null;
    }
    if (!frameDocument || !frameWindow || !frameDocument.documentElement) {
      return null;
    }
    const output = {
      width: Math.max(1, Math.round(params.output.width)),
      height: Math.max(1, Math.round(params.output.height)),
    };
    const selection = getDocumentSelection(frameWindow);
    const effectiveSelection = cloneHighlightAnimatorSelection(
      selection.text ? selection : params.fallbackSelection,
    );
    // Drawn first, because the page is gone when the tool closes during the downloads.
    const safeCanvas = renderSafeDomCanvas({
      frameDocument,
      crop: params.crop,
      output,
    });
    const svg = yield* serializeFrameDocumentToSvg({
      frameDocument,
      frameWindow,
      crop: params.crop,
      output,
      proxy: params.proxy,
    });
    const canvas = yield* renderSvgToCanvas({
      svg,
      output,
    });
    const scaleX = output.width / params.crop.width;
    const scaleY = output.height / params.crop.height;
    const rects = effectiveSelection.rects
      .map((rect) => ({
        x: (rect.x - params.crop.x) * scaleX,
        y: (rect.y - params.crop.y) * scaleY,
        width: rect.width * scaleX,
        height: rect.height * scaleY,
      }))
      .filter(
        (rect) =>
          rect.x + rect.width > 0 &&
          rect.y + rect.height > 0 &&
          rect.x < output.width &&
          rect.y < output.height,
      );
    let dataUrl: string;
    try {
      dataUrl = canvas.toDataURL("image/png");
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "SecurityError") {
        throw new Error("Could not export this page frame.");
      }
      dataUrl = safeCanvas.toDataURL("image/png");
    }
    return {
      dataUrl,
      width: output.width,
      height: output.height,
      text: effectiveSelection.text,
      rects,
    };
  });
}
