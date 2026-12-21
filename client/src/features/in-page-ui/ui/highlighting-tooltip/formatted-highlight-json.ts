import { generateJSON } from "@tiptap/html";
import { StarterKit } from "@tiptap/starter-kit";
import { Image } from "@tiptap/extension-image";
import { type JSONContent } from "@tiptap/core";

/** Loaded on demand so TipTap stays out of the eager content script graph. */
export function formattedHighlightHtmlToJson(html: string): JSONContent {
  return generateJSON(html, [StarterKit, Image]);
}
