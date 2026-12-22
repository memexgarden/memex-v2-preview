import type { Json } from "@app/common/features/core/database/database.types";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import { extractTextFromTiptapJSON } from "@app/common/features/annotations/types";
import { getSchema } from "@tiptap/core";
import { Image } from "@tiptap/extension-image";
import { DOMParser as ProseMirrorDOMParser } from "@tiptap/pm/model";
import { StarterKit } from "@tiptap/starter-kit";
import { parseHTML } from "linkedom";
import { replaceAnnotationImageNodes } from "./annotation-images";
import { MEMEX_V1_FIREBASE_PROJECT_ID } from "./contracts";
import { stringValue } from "./source-document-values";

const MEMEX_V1_TIPTAP_HTML_PARSER = ProseMirrorDOMParser.fromSchema(
  getSchema([StarterKit, Image]),
);

function tiptapTextDocument(text: string | null): Json {
  return {
    type: "doc",
    content: text
      ? [
          {
            type: "paragraph",
            content: [{ type: "text", text }],
          },
        ]
      : [],
  };
}

export function tiptapHtmlDocument(html: string): JSONContent {
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  return MEMEX_V1_TIPTAP_HTML_PARSER.parse(
    document.body as unknown as Node,
  ).toJSON();
}

export function semanticText(content: JSONContent): string | null {
  return stringValue(extractTextFromTiptapJSON({ content }));
}

export function memexReferenceDocument(params: {
  selectorId: string;
  noteContent: JSONContent | null;
}): Json {
  return {
    type: "doc",
    content: [
      {
        type: "memex-reference",
        attrs: { contentId: params.selectorId },
      },
      ...(params.noteContent?.content ?? []),
    ] as Json,
  };
}

export function parseSelector(value: unknown): Json | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Json;
  }
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Json)
      : null;
  } catch {
    return null;
  }
}

export function jsonObject(
  value: Json | null | undefined,
): { [key: string]: Json | undefined } | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : null;
}

export function buildTextSelectorMetadata(
  sourceSelector: Json | null,
  formattedBody: string | null,
  sourceId: string,
): { metadata: Json; quote: string | null } {
  const source = jsonObject(sourceSelector);
  const descriptor = jsonObject(source?.descriptor);
  const selectors = Array.isArray(descriptor?.content)
    ? descriptor.content
    : [];
  const selectorByType = new Map(
    selectors.flatMap((selector) => {
      const object = jsonObject(selector);
      return typeof object?.type === "string"
        ? [[object.type, object] as const]
        : [];
    }),
  );
  const quoteSelector = selectorByType.get("TextQuoteSelector");
  const positionSelector = selectorByType.get("TextPositionSelector");
  const sourceQuote =
    typeof source?.quote === "string" ? source.quote.trim() : "";
  const exactQuote = stringValue(quoteSelector?.exact);
  const formattedContent = formattedBody
    ? tiptapHtmlDocument(formattedBody)
    : null;
  const formattedText = formattedContent
    ? semanticText(formattedContent)
    : null;
  const sourceQuoteContent = sourceQuote
    ? tiptapHtmlDocument(sourceQuote)
    : null;
  const quote =
    exactQuote ??
    formattedText ??
    (sourceQuoteContent ? semanticText(sourceQuoteContent) : null);
  const content: Json =
    formattedContent && formattedText
      ? (formattedContent as Json)
      : quote
        ? tiptapTextDocument(quote)
        : tiptapTextDocument(null);
  return {
    quote,
    metadata: {
      selector_type: "text_selector",
      quote: quote ?? "",
      content: replaceAnnotationImageNodes(content as JSONContent) as Json,
      prefix:
        typeof quoteSelector?.prefix === "string"
          ? quoteSelector.prefix
          : undefined,
      suffix:
        typeof quoteSelector?.suffix === "string"
          ? quoteSelector.suffix
          : undefined,
      start:
        typeof positionSelector?.start === "number"
          ? positionSelector.start
          : undefined,
      end:
        typeof positionSelector?.end === "number"
          ? positionSelector.end
          : undefined,
      position: descriptor
        ? {
            strategy: descriptor.strategy,
            selectors: descriptor.content,
          }
        : undefined,
      migration_source: {
        project_id: MEMEX_V1_FIREBASE_PROJECT_ID,
        collection: "personalAnnotationSelector",
        source_id: sourceId,
        source_selector: sourceSelector,
      },
    },
  };
}
