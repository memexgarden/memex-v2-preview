import { type Content } from "@tiptap/react";
import { type SelectorEntity } from "@app/common/features/page-interactions/types";
import { type JSONContent } from "@app/common/features/core/types/tiptap-json-content";

type PdfTextMarkupType = "highlight" | "underline" | "strikeout" | "squiggly";
export function getPdfTextMarkupType(
  selector: SelectorEntity | null,
): PdfTextMarkupType | null {
  if (selector?.selector_type !== "text_selector") {
    return null;
  }
  const position = selector.position;
  const pdfMarkupType =
    position != null &&
    typeof position === "object" &&
    !Array.isArray(position) &&
    "pdfMarkupType" in position
      ? position.pdfMarkupType
      : null;
  if (
    pdfMarkupType === "highlight" ||
    pdfMarkupType === "underline" ||
    pdfMarkupType === "strikeout" ||
    pdfMarkupType === "squiggly"
  ) {
    return pdfMarkupType;
  }
  return null;
}
const isTiptapJsonContent = (value: unknown): value is JSONContent =>
  value != null && typeof value === "object" && !Array.isArray(value);
const isEmptyParagraphContent = (node: JSONContent): boolean =>
  node.type === "paragraph" &&
  (!Array.isArray(node.content) || node.content.length === 0);
export function stripTrailingEmptyParagraphsFromSelectorContent(
  content: Content,
): Content {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    let endIndex = content.length;
    while (
      endIndex > 0 &&
      isTiptapJsonContent(content[endIndex - 1]) &&
      isEmptyParagraphContent(content[endIndex - 1])
    ) {
      endIndex -= 1;
    }
    return endIndex === content.length ? content : content.slice(0, endIndex);
  }
  if (!isTiptapJsonContent(content) || !Array.isArray(content.content)) {
    return content;
  }
  let endIndex = content.content.length;
  while (
    endIndex > 0 &&
    isEmptyParagraphContent(content.content[endIndex - 1])
  ) {
    endIndex -= 1;
  }
  if (endIndex === content.content.length) {
    return content;
  }
  return {
    ...content,
    content: content.content.slice(0, endIndex),
  };
}
// A highlight stored only as text, as a document, so it renders like the
// highlights that carry their own content.
export const getTextSelectorHighlightContent = (
  highlight: string,
): JSONContent => ({
  type: "doc",
  content: highlight
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
    .map((paragraph) => ({
      type: "paragraph",
      content: paragraph
        .split("\n")
        .flatMap((line, index) => [
          ...(index > 0 ? [{ type: "hardBreak" }] : []),
          ...(line.length > 0 ? [{ type: "text", text: line }] : []),
        ]),
    })),
});
