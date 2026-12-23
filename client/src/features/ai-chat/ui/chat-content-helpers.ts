import type { JSONContent } from "@tiptap/core";
import type {
  OpenRouterMessage,
  LegacyChatMessageEntity as ChatMessageEntity,
} from "@app/common/features/ai-chat/types";
import { createStoredReferenceToken } from "@app/common/features/core/utils/ai/reference-tokens";
import { extractAssistantMessageMarkdown } from "../utils/assistant-message-markdown";

export const EMPTY_DOC: JSONContent = { type: "doc", content: [] };

function isMemexReferenceNode(node: JSONContent): boolean {
  return node.type === "memex-reference";
}

export function normalizeResponseNoteReferenceBlocks(
  content: JSONContent,
): JSONContent {
  const normalizeNode = (node: JSONContent): JSONContent => {
    if (!Array.isArray(node.content)) {
      return node;
    }

    let changedChildren = false;
    const nextContent = node.content.flatMap((child) => {
      const normalizedChild = normalizeNode(child);
      changedChildren ||= normalizedChild !== child;

      if (
        normalizedChild.type !== "paragraph" ||
        !Array.isArray(normalizedChild.content)
      ) {
        return [normalizedChild];
      }

      const referenceNodes =
        normalizedChild.content.filter(isMemexReferenceNode);
      if (referenceNodes.length === 0) {
        return [normalizedChild];
      }

      changedChildren = true;
      const paragraphContent = normalizedChild.content.filter(
        (paragraphChild) => !isMemexReferenceNode(paragraphChild),
      );
      const nextNodes: JSONContent[] = [];

      if (paragraphContent.length > 0) {
        nextNodes.push({
          ...normalizedChild,
          content: paragraphContent,
        });
      }

      nextNodes.push(...referenceNodes);
      return nextNodes;
    });

    return changedChildren ? { ...node, content: nextContent } : node;
  };

  return normalizeNode(content);
}

export function isEmptyJsonDoc(content: JSONContent | undefined): boolean {
  return (
    !content ||
    (content.type === "doc" &&
      (!Array.isArray(content.content) || content.content.length === 0))
  );
}

function getDocContentBlocks(content: JSONContent | undefined): JSONContent[] {
  if (content?.type !== "doc" || !Array.isArray(content.content)) {
    return [];
  }

  return content.content;
}

function isEmptyParagraphBlock(node: JSONContent | undefined): boolean {
  return (
    node?.type === "paragraph" &&
    (!Array.isArray(node.content) || node.content.length === 0)
  );
}

export function appendPromptTemplateToDraftContent(
  currentContent: JSONContent | undefined,
  templateContent: JSONContent,
): JSONContent {
  const currentBlocks = getDocContentBlocks(currentContent);
  const templateBlocks = getDocContentBlocks(templateContent);

  if (templateBlocks.length === 0) {
    return currentContent ?? EMPTY_DOC;
  }

  if (currentBlocks.length === 0) {
    return {
      type: "doc",
      content: [...templateBlocks],
    };
  }

  const needsSeparator = !isEmptyParagraphBlock(
    currentBlocks[currentBlocks.length - 1],
  );

  return {
    type: "doc",
    content: [
      ...currentBlocks,
      ...(needsSeparator ? [{ type: "paragraph" as const }] : []),
      ...templateBlocks,
    ],
  };
}

export function extractAssistantMarkdownForHydration(
  message: ChatMessageEntity,
): string | null {
  return extractAssistantMessageMarkdown(message);
}

export function hasStoredMarkdownSyntax(value: string): boolean {
  return (
    /\*\*[^*]+\*\*/.test(value) ||
    /(^|\n)\s*(?:[-*+]\s+|\d+\.\s+|#{1,6}\s+)/.test(value) ||
    /\{\{content:[^}]+\}\}/.test(value)
  );
}

export function isPlainTextEditorDocument(content: JSONContent): boolean {
  return (
    content.type === "doc" &&
    Array.isArray(content.content) &&
    content.content.every(
      (block) =>
        block.type === "paragraph" &&
        (!Array.isArray(block.content) ||
          block.content.every(
            (node) =>
              node.type === "text" && (!node.marks || node.marks.length === 0),
          )),
    )
  );
}

function getReferenceOnlyBlockContentIds(block: JSONContent): string[] | null {
  if (
    block.type !== "paragraph" ||
    !Array.isArray(block.content) ||
    block.content.length === 0
  ) {
    return null;
  }

  const contentIds: string[] = [];
  for (const node of block.content) {
    if (
      node.type !== "memex-reference" &&
      node.type !== "memex-inline-reference" &&
      node.type !== "memex-block-reference"
    ) {
      return null;
    }

    const contentId =
      typeof node.attrs?.contentId === "string"
        ? node.attrs.contentId.trim()
        : typeof node.attrs?.content_id === "string"
          ? node.attrs.content_id.trim()
          : "";
    if (!contentId) {
      return null;
    }
    contentIds.push(contentId);
  }

  return contentIds;
}

export function removeThreadWideFallbackReferenceBlock(
  content: JSONContent,
  fallbackReferenceContentEntityIds: string[],
): JSONContent | null {
  if (!Array.isArray(content.content)) {
    return null;
  }

  const fallbackIds = new Set(
    fallbackReferenceContentEntityIds
      .map((contentId) => contentId.trim())
      .filter(Boolean),
  );
  if (fallbackIds.size === 0) {
    return null;
  }

  let didRemoveBlock = false;
  const nextBlocks = content.content.filter((block) => {
    const blockContentIds = getReferenceOnlyBlockContentIds(block);
    if (blockContentIds == null) {
      return true;
    }

    const blockIds = new Set(blockContentIds);
    const isThreadWideFallback =
      blockIds.size === fallbackIds.size &&
      [...blockIds].every((contentId) => fallbackIds.has(contentId));
    if (isThreadWideFallback) {
      didRemoveBlock = true;
      return false;
    }
    return true;
  });

  if (!didRemoveBlock) {
    return null;
  }

  return {
    ...content,
    content: nextBlocks.length > 0 ? nextBlocks : [{ type: "paragraph" }],
  };
}

export function rewriteContentIdsInEditorContent(
  node: JSONContent,
  replacements: Record<string, string>,
): JSONContent {
  const nextNode = JSON.parse(JSON.stringify(node)) as JSONContent;

  const visit = (current: JSONContent) => {
    if (current.attrs && typeof current.attrs === "object") {
      const rawValue = current.attrs.contentId;
      if (typeof rawValue === "string" && replacements[rawValue] != null) {
        current.attrs.contentId = replacements[rawValue];
      }
    }

    if (Array.isArray(current.content)) {
      for (const child of current.content) {
        visit(child);
      }
    }
  };

  visit(nextNode);
  return nextNode;
}

export function rewriteStoredReferenceIdsInOpenRouterContent(
  content: OpenRouterMessage["content"],
  replacements: Record<string, string>,
): OpenRouterMessage["content"] {
  const rewriteText = (text: string): string =>
    text.replace(/\{\{content:([^}]+)\}\}/g, (match, rawReferenceId) => {
      const referenceId = rawReferenceId.trim();
      const replacement = replacements[referenceId];
      return replacement ? createStoredReferenceToken(replacement) : match;
    });

  if (typeof content === "string") {
    return rewriteText(content);
  }

  if (!Array.isArray(content)) {
    return content;
  }

  return content.map((part) =>
    part?.type === "text" && typeof part.text === "string"
      ? {
          ...part,
          text: rewriteText(part.text),
        }
      : part,
  );
}
