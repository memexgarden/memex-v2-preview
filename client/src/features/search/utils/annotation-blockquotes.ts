import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import {
  getAnnotationJsonChildren,
  isAnnotationJsonNode,
} from "./annotation-json-nodes";

const splitInlineContentIntoLines = (
  content: JSONContent[] | undefined,
): JSONContent[][] => {
  if (!Array.isArray(content)) {
    return [];
  }
  const lines: JSONContent[][] = [[]];
  for (const node of content) {
    if (node.type === "hardBreak") {
      lines.push([]);
      continue;
    }
    lines[lines.length - 1]?.push(node);
  }
  return lines;
};

const stripMarkdownBlockquoteMarkerFromLine = (
  line: JSONContent[],
): {
  isBlockquote: boolean;
  content: JSONContent[];
} => {
  let markerStripped = false;
  const nextLine = line.map((node) => {
    if (markerStripped || typeof node.text !== "string") {
      return node;
    }
    const strippedText = node.text.replace(/^>\s?/, "");
    if (strippedText === node.text) {
      return node;
    }
    markerStripped = true;
    return {
      ...node,
      text: strippedText,
    };
  });
  return {
    isBlockquote: markerStripped,
    content: nextLine,
  };
};

const splitMarkdownBlockquoteParagraph = (
  block: JSONContent,
): JSONContent[] | null => {
  const lines = splitInlineContentIntoLines(block.content);
  if (lines.length === 0) {
    return null;
  }
  const parsedLines = lines.map(stripMarkdownBlockquoteMarkerFromLine);
  if (!parsedLines.some((line) => line.isBlockquote)) {
    return null;
  }
  const outputBlocks: JSONContent[] = [];
  let pendingBlockquoteParagraphs: JSONContent[] = [];
  const flushBlockquote = () => {
    if (pendingBlockquoteParagraphs.length === 0) {
      return;
    }
    outputBlocks.push({
      type: "blockquote",
      content: pendingBlockquoteParagraphs,
    });
    pendingBlockquoteParagraphs = [];
  };
  for (const line of parsedLines) {
    const paragraph = {
      ...block,
      content: line.content,
    };
    if (line.isBlockquote) {
      pendingBlockquoteParagraphs.push(paragraph);
      continue;
    }
    flushBlockquote();
    outputBlocks.push(paragraph);
  }
  flushBlockquote();
  return outputBlocks;
};

export const renderMarkdownBlockquotesInReadOnlyContent = (
  content: unknown,
): unknown => {
  if (!isAnnotationJsonNode(content)) {
    return content;
  }
  const blocks = getAnnotationJsonChildren(content);
  if (blocks.length === 0) {
    return content;
  }
  let changed = false;
  const nextBlocks = blocks.flatMap((block) => {
    if (block.type !== "paragraph") {
      return [block];
    }
    const splitBlocks = splitMarkdownBlockquoteParagraph(block);
    if (splitBlocks == null) {
      return [block];
    }
    changed = true;
    return splitBlocks;
  });
  return changed
    ? {
        ...content,
        content: nextBlocks,
      }
    : content;
};
