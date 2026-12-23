import type { JSONContent } from "@tiptap/react";
import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";

export type MemexReferenceStorageAttrs = {
  contentId: string;
  tagId?: string;
  chatMessageId?: string;
  chatMessageNumber?: number;
  searchChunkContext?: string;
  startTime?: number;
  endTime?: number;
};

const getFiniteNonNegativeNumber = (value: unknown): number | undefined => {
  const numberValue = typeof value === "string" ? Number(value) : value;
  return typeof numberValue === "number" &&
    Number.isFinite(numberValue) &&
    numberValue >= 0
    ? numberValue
    : undefined;
};

export const toStorageReference = (
  attrs: Record<string, unknown> = {},
): MemexReferenceStorageAttrs => {
  const contentId =
    (attrs.contentId as ContentEntity["id"]) ??
    (attrs.content_id as ContentEntity["id"]) ??
    (attrs.selectorId as ContentEntity["id"]);
  return {
    contentId,
    tagId:
      (attrs.tag_id as TagEntity["id"]) ?? (attrs.tagId as TagEntity["id"]),
    chatMessageId:
      (attrs.chat_message_id as string) ?? (attrs.chatMessageId as string),
    chatMessageNumber: (() => {
      const value =
        (attrs.chat_message_number as number | string | undefined) ??
        (attrs.chatMessageNumber as number | string | undefined);
      if (typeof value === "number" && Number.isFinite(value)) {
        return value;
      }
      if (typeof value === "string" && value.trim().length > 0) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) {
          return parsed;
        }
      }
      return undefined;
    })(),
    searchChunkContext:
      (attrs.search_chunk_context as string) ??
      (attrs.searchChunkContext as string),
    startTime: getFiniteNonNegativeNumber(attrs.start_time ?? attrs.startTime),
    endTime: getFiniteNonNegativeNumber(attrs.end_time ?? attrs.endTime),
  };
};

const normalizeNodeForStorage = (node: JSONContent): JSONContent => {
  if (
    node.type === "memex-inline-reference" ||
    node.type === "memex-block-reference"
  ) {
    const attributes = toStorageReference(
      node.attrs as Record<string, ContentEntity["id"] | TagEntity["id"]>,
    );
    return {
      type: "memex-reference",
      attrs: {
        tag_id: attributes.tagId,
        contentId: attributes.contentId,
        chat_message_id: attributes.chatMessageId,
        chat_message_number: attributes.chatMessageNumber,
        search_chunk_context: attributes.searchChunkContext,
        start_time: attributes.startTime,
        end_time: attributes.endTime,
      },
    };
  }

  if (node.content?.length) {
    return {
      ...node,
      content: node.content.map(normalizeNodeForStorage),
    };
  }

  return node;
};

export const normalizeDocForStorage = (doc: JSONContent): JSONContent => {
  if (!doc || typeof doc !== "object") return doc;
  if (Array.isArray(doc.content)) {
    const content = doc.content.map(normalizeNodeForStorage);
    return { ...doc, content };
  }
  return doc;
};
