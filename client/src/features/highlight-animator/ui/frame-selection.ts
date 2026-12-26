import type { FrameRect } from "./animator-types";

export type HighlightAnimatorFrameCapture = {
  dataUrl: string;
  width: number;
  height: number;
  text: string;
  rects: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
};

export type HighlightAnimatorSelection = Pick<
  HighlightAnimatorFrameCapture,
  "text" | "rects"
> & {
  range?: Range;
  textSegments?: Array<{
    endOffset: number;
    path: number[];
    startOffset: number;
  }>;
};

export function getFrameCropRect(params: {
  frame: FrameRect;
  iframe: HTMLIFrameElement;
  surface: HTMLElement;
}): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const surfaceRect = params.surface.getBoundingClientRect();
  const iframeRect = params.iframe.getBoundingClientRect();
  const x = (surfaceRect.width * params.frame.x) / 100;
  const y = (surfaceRect.height * params.frame.y) / 100;
  const width = (surfaceRect.width * params.frame.width) / 100;
  const height = (surfaceRect.height * params.frame.height) / 100;
  return {
    x: surfaceRect.left + x - iframeRect.left,
    y: surfaceRect.top + y - iframeRect.top,
    width,
    height,
  };
}

export function getDocumentSelection(
  frameWindow: Window,
): HighlightAnimatorSelection {
  const selection = frameWindow.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return {
      text: "",
      rects: [],
    };
  }
  const range = selection.getRangeAt(0);
  const text = range.toString().replace(/\s+/g, " ").trim();
  const rects = Array.from(range.getClientRects())
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .map((rect) => ({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    }));
  const textSegments = createSyntheticTextSegments(range);
  return {
    text,
    rects,
    range: range.cloneRange(),
    textSegments,
  };
}

export function cloneHighlightAnimatorSelection(
  selection: HighlightAnimatorSelection,
): HighlightAnimatorSelection {
  return {
    text: selection.text,
    rects: selection.rects.map((rect) => ({
      ...rect,
    })),
    range: selection.range?.cloneRange(),
    textSegments: selection.textSegments?.map((segment) => ({
      endOffset: segment.endOffset,
      path: [...segment.path],
      startOffset: segment.startOffset,
    })),
  };
}

function getNodePath(root: Node, node: Node): number[] | null {
  const path: number[] = [];
  let current: Node | null = node;
  while (current && current !== root) {
    const parent: Node | null = current.parentNode;
    if (!parent) {
      return null;
    }
    path.unshift(Array.prototype.indexOf.call(parent.childNodes, current));
    current = parent;
  }
  return current === root ? path : null;
}

function getNodeByPath(root: Node, path: number[]): Node | null {
  let current: Node | null = root;
  for (const index of path) {
    current = current?.childNodes[index] ?? null;
    if (!current) {
      return null;
    }
  }
  return current;
}

function createSyntheticTextSegments(
  range: Range,
): HighlightAnimatorSelection["textSegments"] {
  const ownerDocument = range.commonAncestorContainer.ownerDocument;
  const root = ownerDocument?.documentElement;
  if (!root) {
    return undefined;
  }
  const segments = collectRangeTextSegments(range);
  return segments
    .map((segment) => {
      const path = getNodePath(root, segment.node);
      return path
        ? {
            endOffset: segment.endOffset,
            path,
            startOffset: segment.startOffset,
          }
        : null;
    })
    .filter(
      (
        segment,
      ): segment is {
        endOffset: number;
        path: number[];
        startOffset: number;
      } => segment != null,
    );
}

export function recreateSelectionFromSynthetic(
  frameDocument: Document,
  selection: HighlightAnimatorSelection,
): HighlightAnimatorSelection | null {
  const root = frameDocument.documentElement;
  if (!selection.textSegments?.length || !root) {
    return null;
  }
  const resolvedSegments = selection.textSegments
    .map((segment) => {
      const node = getNodeByPath(root, segment.path);
      return node?.nodeType === Node.TEXT_NODE
        ? {
            ...segment,
            node: node as Text,
          }
        : null;
    })
    .filter(
      (
        segment,
      ): segment is {
        endOffset: number;
        node: Text;
        path: number[];
        startOffset: number;
      } => segment != null,
    );
  if (resolvedSegments.length === 0) {
    return null;
  }
  const firstSegment = resolvedSegments[0];
  const lastSegment = resolvedSegments[resolvedSegments.length - 1];
  const range = frameDocument.createRange();
  range.setStart(
    firstSegment.node,
    Math.min(firstSegment.startOffset, firstSegment.node.length),
  );
  range.setEnd(
    lastSegment.node,
    Math.min(lastSegment.endOffset, lastSegment.node.length),
  );
  const rects = Array.from(range.getClientRects())
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .map((rect) => ({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    }));
  return {
    text: selection.text,
    rects,
    range,
    textSegments: selection.textSegments.map((segment) => ({
      endOffset: segment.endOffset,
      path: [...segment.path],
      startOffset: segment.startOffset,
    })),
  };
}

export function rectIntersectsCrop(
  rect: DOMRect,
  crop: ReturnType<typeof getFrameCropRect>,
): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x + rect.width > crop.x &&
    rect.y + rect.height > crop.y &&
    rect.x < crop.x + crop.width &&
    rect.y < crop.y + crop.height
  );
}

export function selectionRectIntersectsCrop(
  rect: HighlightAnimatorRect,
  crop: ReturnType<typeof getFrameCropRect>,
): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x + rect.width > crop.x &&
    rect.y + rect.height > crop.y &&
    rect.x < crop.x + crop.width &&
    rect.y < crop.y + crop.height
  );
}

export type HighlightAnimatorRect = HighlightAnimatorSelection["rects"][number];

export function collectRangeTextSegments(range: Range): Array<{
  node: Text;
  startOffset: number;
  endOffset: number;
}> {
  const ownerDocument = range.commonAncestorContainer.ownerDocument;
  if (!ownerDocument) {
    return [];
  }
  const root = range.commonAncestorContainer;
  const walker = ownerDocument.createTreeWalker(
    root.nodeType === Node.TEXT_NODE
      ? (root.parentNode ?? ownerDocument.body)
      : root,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode: (node) => {
        try {
          return range.intersectsNode(node)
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
  }> = [];
  let node = walker.nextNode();
  while (node) {
    const textNode = node as Text;
    const startOffset =
      textNode === range.startContainer ? range.startOffset : 0;
    const endOffset =
      textNode === range.endContainer ? range.endOffset : textNode.length;
    if (endOffset > startOffset) {
      segments.push({
        node: textNode,
        startOffset,
        endOffset,
      });
    }
    node = walker.nextNode();
  }
  return segments;
}

const SELECTION_EVENTS = [
  "selectionchange",
  "mouseup",
  "keyup",
  "touchend",
] as const;

/** Reports the selected text of the frame after the selection settles. Returns the cleanup. */
export function listenToFrameSelection({
  frameDocument,
  frameWindow,
  onSelection,
}: {
  frameDocument: Document;
  frameWindow: Window;
  onSelection: (selection: HighlightAnimatorSelection) => void;
}): () => void {
  let selectionTimeout: number | undefined;
  const handleDirectSelectionChange = () => {
    if (selectionTimeout) window.clearTimeout(selectionTimeout);
    selectionTimeout = window.setTimeout(() => {
      selectionTimeout = undefined;
      const selection = getDocumentSelection(frameWindow);
      if (!selection.text.trim()) return;
      onSelection(selection);
    }, 80);
  };
  for (const eventName of SELECTION_EVENTS) {
    frameDocument.addEventListener(eventName, handleDirectSelectionChange);
  }
  return () => {
    if (selectionTimeout) window.clearTimeout(selectionTimeout);
    for (const eventName of SELECTION_EVENTS) {
      frameDocument.removeEventListener(eventName, handleDirectSelectionChange);
    }
  };
}

/** The crop can be one pixel outside the page frame, because of rounding. */
export function isCropInsideIframe({
  crop,
  iframe,
}: {
  crop: ReturnType<typeof getFrameCropRect>;
  iframe: HTMLIFrameElement;
}): boolean {
  const iframeRect = iframe.getBoundingClientRect();
  return !(
    crop.x < -1 ||
    crop.y < -1 ||
    crop.x + crop.width > iframeRect.width + 1 ||
    crop.y + crop.height > iframeRect.height + 1
  );
}
