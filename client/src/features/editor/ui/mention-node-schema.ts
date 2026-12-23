import { mergeAttributes } from "@tiptap/core";

export const commonAttrs = {
  contentId: {
    default: null,
  },
  selectorId: {
    default: null,
  },
  tagId: {
    default: null,
  },
  highlight: {
    default: null,
  },
  comment: {
    default: null,
  },
  title: {
    default: null,
  },
  url: {
    default: null,
  },
  favicon: {
    default: null,
  },
  startTime: {
    default: null,
  },
  youtubeId: {
    default: null,
  },
  content: {
    default: null,
  },
  endTime: {
    default: null,
  },
  speakerId: {
    default: null,
  },
  imageUrl: {
    default: null,
  },
  imageId: {
    default: null,
  },
  chatMessageId: {
    default: null,
  },
  chatMessageNumber: {
    default: null,
  },
  searchChunkContext: {
    default: null,
  },
  renderType: {
    default: null,
  },
  referenceType: {
    default: null,
  },
  color: {
    default: null,
  },
  isLoading: {
    default: false,
  },
  isError: {
    default: false,
  },
};
export const userAttrs = {
  userId: {
    default: null,
  },
  fallbackName: {
    default: null,
  },
  avatarSrc: {
    default: null,
  },
};
export const createParseHTML = (tag: string) => {
  return [
    {
      tag,
      getAttrs: (node: unknown) => {
        if (typeof node === "string") return false;
        const element = node as HTMLElement;
        return {
          contentId: element.getAttribute("data-content-id") || null,
          tagId: element.getAttribute("data-tag-id") || null,
          chatMessageId: element.getAttribute("data-chat-message-id") || null,
          chatMessageNumber: (() => {
            const value = element.getAttribute("data-chat-message-number");
            if (value == null || value.trim().length === 0) {
              return null;
            }
            const parsed = Number(value);
            return Number.isFinite(parsed) ? parsed : null;
          })(),
          searchChunkContext:
            element.getAttribute("data-search-chunk-context") || null,
          startTime: (() => {
            const attribute = element.getAttribute("data-start-time");
            if (attribute == null) {
              return null;
            }
            const value = Number(attribute);
            return Number.isFinite(value) && value >= 0 ? value : null;
          })(),
          endTime: (() => {
            const attribute = element.getAttribute("data-end-time");
            if (attribute == null) {
              return null;
            }
            const value = Number(attribute);
            return Number.isFinite(value) && value >= 0 ? value : null;
          })(),
          speakerId: element.getAttribute("data-speaker-id") || null,
          id: element.getAttribute("data-id") || null,
        };
      },
    },
  ];
};
export const createRenderHTML = (
  tag: "span" | "div",
  dataType: string,
  className: string,
  style?: string,
) => {
  return ({
    HTMLAttributes,
    node,
  }: {
    HTMLAttributes: Record<string, unknown>;
    node: {
      attrs: Record<string, unknown>;
    };
  }): [string, Record<string, unknown>] => {
    const attrs: Record<string, string | null> = {
      "data-type": dataType,
      class: className,
    };
    if (style) {
      attrs.style = style;
    }
    if (node.attrs.contentId)
      attrs["data-content-id"] = String(node.attrs.contentId);
    if (node.attrs.tagId) attrs["data-tag-id"] = String(node.attrs.tagId);
    if (node.attrs.chatMessageId) {
      attrs["data-chat-message-id"] = String(node.attrs.chatMessageId);
    }
    if (node.attrs.chatMessageNumber != null) {
      attrs["data-chat-message-number"] = String(node.attrs.chatMessageNumber);
    }
    if (node.attrs.searchChunkContext) {
      attrs["data-search-chunk-context"] = String(
        node.attrs.searchChunkContext,
      );
    }
    if (node.attrs.startTime != null) {
      attrs["data-start-time"] = String(node.attrs.startTime);
    }
    if (node.attrs.endTime != null) {
      attrs["data-end-time"] = String(node.attrs.endTime);
    }
    if (node.attrs.speakerId) {
      attrs["data-speaker-id"] = String(node.attrs.speakerId);
    }
    if (node.attrs.id) attrs["data-id"] = String(node.attrs.id);
    return [tag, mergeAttributes(HTMLAttributes, attrs)] as [
      string,
      Record<string, unknown>,
    ];
  };
};
