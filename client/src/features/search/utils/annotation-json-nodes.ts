import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";

export const isAnnotationJsonNode = (value: unknown): value is JSONContent =>
  value != null && typeof value === "object";

export const getAnnotationJsonChildren = (node: JSONContent): JSONContent[] =>
  Array.isArray(node.content) ? node.content.filter(isAnnotationJsonNode) : [];

const getTrimmedTextValue = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const isAnnotationReferenceNode = (node: JSONContent): boolean =>
  node.type === "memex-reference" || node.type === "memex-block-reference";

const isMeaningfulAnnotationJsonNode = (node: JSONContent): boolean => {
  if (getTrimmedTextValue(node.text).length > 0) {
    return true;
  }
  if (
    node.type === "memex-reference" ||
    node.type === "memex-block-reference" ||
    node.type === "image"
  ) {
    return true;
  }
  return getAnnotationJsonChildren(node).some(isMeaningfulAnnotationJsonNode);
};

export const trimMeaningfulAnnotationBlocks = (
  blocks: JSONContent[],
): JSONContent[] => {
  const firstMeaningfulIndex = blocks.findIndex(isMeaningfulAnnotationJsonNode);
  if (firstMeaningfulIndex < 0) {
    return [];
  }
  let lastMeaningfulIndex = blocks.length - 1;
  while (
    lastMeaningfulIndex >= firstMeaningfulIndex &&
    !isMeaningfulAnnotationJsonNode(blocks[lastMeaningfulIndex])
  ) {
    lastMeaningfulIndex -= 1;
  }
  return blocks.slice(firstMeaningfulIndex, lastMeaningfulIndex + 1);
};

export const getAnnotationReferenceNodeIds = (node: JSONContent): string[] => {
  if (!isAnnotationReferenceNode(node) || node.attrs == null) {
    return [];
  }
  const attrs = node.attrs as Record<string, unknown>;
  const ids = [
    attrs.contentId,
    attrs.content_id,
    attrs.selectorId,
    attrs.selector_id,
  ];
  return ids.filter(
    (id): id is string => typeof id === "string" && id.trim().length > 0,
  );
};

export const collectAnnotationText = (node: JSONContent): string => {
  if (node.type === "hardBreak") {
    return "\n";
  }
  const textParts: string[] = [];
  const nodeText = getTrimmedTextValue(node.text);
  if (nodeText.length > 0) {
    textParts.push(nodeText);
  }
  for (const child of getAnnotationJsonChildren(node)) {
    const childText = collectAnnotationText(child);
    if (childText.length > 0) {
      textParts.push(childText);
    }
  }
  return textParts.reduce((combinedText, textPart) => {
    if (combinedText.length === 0) {
      return textPart;
    }
    if (textPart === "\n") {
      return `${combinedText}\n`;
    }
    if (combinedText.endsWith("\n")) {
      return `${combinedText}${textPart}`;
    }
    return `${combinedText} ${textPart}`;
  }, "");
};

export const containsAnnotationReferenceNode = (node: JSONContent): boolean =>
  isAnnotationReferenceNode(node) ||
  getAnnotationJsonChildren(node).some(containsAnnotationReferenceNode);

export const stripAnnotationPlainTextNodes = (
  node: JSONContent,
): JSONContent | null => {
  if (getTrimmedTextValue(node.text).length > 0) {
    return null;
  }
  if (
    isAnnotationReferenceNode(node) ||
    node.type === "image" ||
    node.type === "hardBreak"
  ) {
    return node;
  }
  const children = getAnnotationJsonChildren(node)
    .map(stripAnnotationPlainTextNodes)
    .filter((child): child is JSONContent => child != null);
  if (children.length === 0) {
    return null;
  }
  return {
    ...node,
    content: children,
  };
};

export const stripAnnotationMediaNodes = (
  node: JSONContent,
): JSONContent | null => {
  if (isAnnotationReferenceNode(node) || node.type === "image") {
    return null;
  }
  if (node.content == null) {
    return node;
  }
  return {
    ...node,
    content: node.content
      .map(stripAnnotationMediaNodes)
      .filter((child): child is JSONContent => child != null),
  };
};
