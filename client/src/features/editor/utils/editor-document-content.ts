import type { Content, Editor, JSONContent } from "@tiptap/react";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { decodeHTML } from "@app/common/features/core/utils/html-utils";

export function getInsertableContent(content: Content): Content {
  if (
    content == null ||
    typeof content === "string" ||
    Array.isArray(content)
  ) {
    return content;
  }

  return content.type === "doc" ? (content.content ?? []) : content;
}

export function convertSimpleHtmlToParagraphContent(
  htmlContent: string,
): Content {
  const paragraphTexts = htmlContent
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<p[^>]*>/gi, "")
    .replace(/<[^>]*>/g, "")
    .split(/\n+/)
    .map((text) => decodeHTML(text).trim())
    .filter((text) => text.length > 0);

  return paragraphTexts.map((text) => ({
    type: "paragraph",
    content: [{ type: "text", text }],
  }));
}

function hasMeaningfulNodeContent(
  node: JSONContent | JSONContent[] | string | null | undefined,
): boolean {
  if (!node) {
    return false;
  }

  if (typeof node === "string") {
    return node.trim().length > 0;
  }

  if (Array.isArray(node)) {
    return node.some((child) => hasMeaningfulNodeContent(child));
  }

  if (node.type === "text") {
    return typeof node.text === "string" && node.text.trim().length > 0;
  }

  if (
    node.type === "mention" ||
    node.type === "memex-inline-reference" ||
    node.type === "memex-block-reference" ||
    node.type === "image"
  ) {
    return true;
  }

  return hasMeaningfulNodeContent(node.content);
}

export function isMeaningfullyEmpty(editor: Editor | null): boolean {
  if (!editor || editor.isDestroyed === true) {
    return true;
  }

  return !hasMeaningfulNodeContent(editor.getJSON());
}

export function hasMeaningfulProseMirrorNodeContent(
  node: ProseMirrorNode,
): boolean {
  if (node.isText) {
    return node.text?.trim().length !== 0;
  }

  if (
    node.type.name === "mention" ||
    node.type.name === "memex-inline-reference" ||
    node.type.name === "memex-block-reference" ||
    node.type.name === "image"
  ) {
    return true;
  }

  for (let index = 0; index < node.childCount; index++) {
    const child = node.child(index);
    if (hasMeaningfulProseMirrorNodeContent(child)) {
      return true;
    }
  }

  return false;
}
