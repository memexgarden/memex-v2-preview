import { Effect } from "effect";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import { STORED_REFERENCE_TOKEN_REGEX } from "@app/common/features/core/utils/ai/reference-tokens";
import { marked } from "marked";
import { isNativeHostCapabilityAvailable } from "@/features/core/utils/host-environment";
import { lazyMobileShareFlow } from "@/features/core/live/ui/lazy-ui-modules";
import type { ClipboardServiceInterface } from "@/features/ui-environment/services/types";
import type { EditorCopyFormat } from "./types";

type EditorCopyReference = {
  label: string;
  url: string;
  markdownLabel: string;
};

type EditorCopyReferenceResolver = (
  attrs: Record<string, unknown>,
) => EditorCopyReference;

/** A string is Markdown, as an assistant chat reply stores it. */
type EditorCopyContent = string | JSONContent;

export type EditorCopyOptions = {
  content: EditorCopyContent;
  format: EditorCopyFormat;
  resolveReference: EditorCopyReferenceResolver;
  clipboardService: ClipboardServiceInterface;
};

type HtmlFormatOptions = {
  linkBracketedReferenceNumberOnly?: boolean;
};

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[char] || char,
  );
}

function resolveMarkdownReferences(
  markdown: string,
  resolveReference: EditorCopyReferenceResolver,
): string {
  let result = "";
  let offset = 0;
  for (const match of markdown.matchAll(STORED_REFERENCE_TOKEN_REGEX)) {
    const index = match.index ?? 0;
    const contentId = match[1].trim();
    const { label, url, markdownLabel } = resolveReference({
      contentId,
      label: contentId,
    });
    result += markdown.slice(offset, index);
    result += url ? `[${markdownLabel}](${url})` : label;
    offset = index + match[0].length;
  }
  return result + markdown.slice(offset);
}

// Renders Markdown to HTML and marks stored reference tokens outside code and
// links as `.memex-reference` elements, as the chat renderer does.
function convertMarkdownToReferenceHtml(markdown: string): string {
  const html = marked.parse(markdown, { async: false });
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  while (walker.nextNode()) {
    const textNode = walker.currentNode as Text;
    if (!textNode.parentElement?.closest("pre, code, a")) {
      textNodes.push(textNode);
    }
  }
  for (const textNode of textNodes) {
    const text = textNode.data;
    const matches = Array.from(text.matchAll(STORED_REFERENCE_TOKEN_REGEX));
    if (matches.length === 0) continue;
    const fragment = doc.createDocumentFragment();
    let offset = 0;
    for (const match of matches) {
      const index = match.index ?? 0;
      const contentId = match[1].trim();
      fragment.appendChild(doc.createTextNode(text.slice(offset, index)));
      const reference = doc.createElement("span");
      reference.className = "memex-reference";
      reference.setAttribute("data-content-id", contentId);
      reference.textContent = contentId;
      fragment.appendChild(reference);
      offset = index + match[0].length;
    }
    fragment.appendChild(doc.createTextNode(text.slice(offset)));
    textNode.replaceWith(fragment);
  }
  return doc.body.innerHTML;
}

function parseAndProcessHtml(
  content: string,
  resolveReference: EditorCopyReferenceResolver,
  processor: (
    doc: Document,
    el: Element,
    reference: EditorCopyReference,
  ) => void,
): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(content, "text/html");
  const mentionElements = doc.querySelectorAll(".memex-reference");
  for (const el of Array.from(mentionElements)) {
    const reference = resolveReference({
      tagId: el.getAttribute("tagid") ?? el.getAttribute("data-tag-id"),
      contentId:
        el.getAttribute("contentid") ?? el.getAttribute("data-content-id"),
      label: el.textContent,
    });
    processor(doc, el, reference);
  }
  return doc;
}

function traverseJSONContent(
  content: JSONContent,
  resolveReference: EditorCopyReferenceResolver,
  handlers: {
    text: (text: string) => void;
    reference: (reference: EditorCopyReference) => void;
    paragraph: (content: () => void, isInsideList: boolean) => void;
    list: (items: { content: () => void }[], isOrdered: boolean) => void;
    heading: (level: number, content: () => void) => void;
    other: (node: JSONContent, traverse: (node: JSONContent) => void) => void;
  },
) {
  const traverse = (node: JSONContent, isInsideList = false) => {
    if (node.type === "text") {
      handlers.text(node.text || "");
    } else if (
      node.type === "mention" ||
      node.type === "memex-reference" ||
      node.type === "memex-inline-reference" ||
      node.type === "memex-block-reference"
    ) {
      handlers.reference(resolveReference(node.attrs || {}));
    } else if (node.type === "paragraph") {
      handlers.paragraph(() => {
        if (node.content) {
          for (const child of node.content) {
            traverse(child, isInsideList);
          }
        }
      }, isInsideList);
    } else if (node.type === "bulletList" || node.type === "orderedList") {
      const isOrdered = node.type === "orderedList";
      if (node.content) {
        const items = node.content.map((item) => ({
          content: () => {
            if (item.content) {
              for (const child of item.content) {
                traverse(child, true);
              }
            }
          },
        }));
        handlers.list(items, isOrdered);
      }
    } else if (node.type === "heading") {
      const level =
        typeof node.attrs?.level === "number" ? node.attrs.level : 1;
      handlers.heading(level, () => {
        if (node.content) {
          for (const child of node.content) {
            traverse(child, false);
          }
        }
      });
    } else {
      handlers.other(node, (nextNode) => traverse(nextNode, isInsideList));
    }
  };

  for (const child of content.content ?? []) {
    traverse(child, false);
  }
}

function formatEditorContentToMarkdown(params: {
  content: EditorCopyContent;
  resolveReference: EditorCopyReferenceResolver;
}): string {
  const { content, resolveReference } = params;
  let markdown = "";

  if (typeof content === "string") {
    markdown = resolveMarkdownReferences(content, resolveReference);
  } else {
    traverseJSONContent(content, resolveReference, {
      text: (text) => {
        markdown += text;
      },
      reference: ({ label, url, markdownLabel }) => {
        markdown += url ? `[${markdownLabel}](${url})` : label;
      },
      paragraph: (traverse, isInsideList) => {
        traverse();
        markdown += isInsideList ? "\n" : "\n\n";
      },
      list: (items, isOrdered) => {
        for (const [index, item] of items.entries()) {
          markdown += isOrdered ? `${index + 1}. ` : "* ";
          item.content();
          if (!markdown.endsWith("\n")) {
            markdown += "\n";
          }
        }
        markdown += "\n";
      },
      heading: (level, traverse) => {
        markdown += `${"#".repeat(level)} `;
        traverse();
        markdown += "\n\n";
      },
      other: (node, traverse) => {
        if (node.content) {
          for (const child of node.content) {
            traverse(child);
          }
        }
      },
    });
  }

  return markdown.trim().replace(/\n{3,}/g, "\n\n");
}

function formatEditorContentToHtml(params: {
  content: EditorCopyContent;
  resolveReference: EditorCopyReferenceResolver;
  options?: HtmlFormatOptions;
}): string {
  const { content, resolveReference, options } = params;
  let html = "";

  if (typeof content === "string") {
    const doc = parseAndProcessHtml(
      convertMarkdownToReferenceHtml(content),
      resolveReference,
      (doc, el, reference) => {
        if (
          reference.url &&
          options?.linkBracketedReferenceNumberOnly &&
          /^\[\d+\]$/.test(reference.label)
        ) {
          const fragment = doc.createDocumentFragment();
          fragment.appendChild(doc.createTextNode("["));
          const anchor = doc.createElement("a");
          anchor.href = reference.url;
          anchor.textContent = reference.markdownLabel;
          fragment.appendChild(anchor);
          fragment.appendChild(doc.createTextNode("]"));
          el.parentNode?.replaceChild(fragment, el);
        } else if (reference.url) {
          const anchor = doc.createElement("a");
          anchor.href = reference.url;
          anchor.textContent = reference.label;
          el.parentNode?.replaceChild(anchor, el);
        } else {
          el.textContent = reference.label;
        }
      },
    );
    html = doc.body.innerHTML;
  } else {
    traverseJSONContent(content, resolveReference, {
      text: (text) => {
        html += escapeHtml(text);
      },
      reference: ({ label, url, markdownLabel }) => {
        if (
          url &&
          options?.linkBracketedReferenceNumberOnly &&
          /^\[\d+\]$/.test(label)
        ) {
          html += `[<a target="_blank" href="${escapeHtml(url)}">${escapeHtml(
            markdownLabel,
          )}</a>]`;
        } else if (url) {
          html += `<a target="_blank" href="${escapeHtml(url)}">${escapeHtml(
            label,
          )}</a>`;
        } else {
          html += escapeHtml(label);
        }
      },
      paragraph: (traverse) => {
        html += "<p>";
        traverse();
        html += "</p>";
      },
      list: (items, isOrdered) => {
        const tag = isOrdered ? "ol" : "ul";
        html += `<${tag}>`;
        for (const item of items) {
          html += "<li>";
          item.content();
          html += "</li>";
        }
        html += `</${tag}>`;
      },
      heading: (level, traverse) => {
        html += `<h${level}>`;
        traverse();
        html += `</h${level}>`;
      },
      other: (node, traverse) => {
        if (node.content) {
          for (const child of node.content) {
            traverse(child);
          }
        }
      },
    });
  }

  return html;
}

const PARAGRAPH_ELEMENTS = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "PRE",
  "BLOCKQUOTE",
  "TABLE",
  "HR",
]);
const LINE_ELEMENTS = new Set(["LI", "TR", "DIV"]);

// The text a reader sees in the HTML, without Markdown syntax: the plain-text
// part of rich text, for apps that paste plain text only.
function convertHtmlToPlainText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  let text = "";
  const walk = (node: Node, insidePre: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.textContent ?? "";
      // Skip the line breaks between block tags.
      if (insidePre || !/^\s*\n\s*$/.test(value)) text += value;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    const name = element.nodeName;
    if (name === "BR") {
      text += "\n";
      return;
    }
    if (name === "LI") {
      if (text.length > 0 && !text.endsWith("\n")) text += "\n";
      const list = element.parentElement;
      text +=
        list?.nodeName === "OL"
          ? `${Array.from(list.children).indexOf(element) + 1}. `
          : "• ";
    }
    const childInsidePre = insidePre || name === "PRE";
    element.childNodes.forEach((child) => walk(child, childInsidePre));
    if (name === "TD" || name === "TH") text += "\t";
    if (PARAGRAPH_ELEMENTS.has(name)) text += "\n\n";
    else if (LINE_ELEMENTS.has(name) && !text.endsWith("\n")) text += "\n";
    else if ((name === "UL" || name === "OL") && !text.endsWith("\n\n"))
      text += "\n";
  };
  doc.body.childNodes.forEach((child) => walk(child, false));
  return text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isMobileShareSurface(windowObject: Window): boolean {
  if (isNativeHostCapabilityAvailable(windowObject, "nativeShare")) {
    return true;
  }

  const navigatorObject = windowObject.navigator;
  const userAgent = navigatorObject.userAgent;
  const isMobileUserAgent = /Android|iPhone|iPad|iPod/i.test(userAgent);
  const isTouchAppleTablet =
    navigatorObject.platform === "MacIntel" &&
    navigatorObject.maxTouchPoints > 1;

  return isMobileUserAgent || isTouchAppleTablet;
}

function shareEditorCopyContent(params: {
  source: string;
  text: string;
  title?: string;
}): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    if (typeof window === "undefined" || !isMobileShareSurface(window)) {
      return false;
    }

    // The chat view loads the flow with itself, so the share sheet still opens
    // within the user's click.
    const { requestShareFlow } = yield* Effect.tryPromise({
      try: () => lazyMobileShareFlow.load(),
      catch: (error) => error,
    });
    const result = yield* Effect.tryPromise({
      try: () => requestShareFlow(params),
      catch: (error) => error,
    });
    if (result.status === "error") {
      return yield* Effect.fail(
        new Error(result.error ?? "Failed to open share sheet"),
      );
    }
    return result.status !== "unsupported";
  });
}

export function copyEditorContentEffect({
  content,
  format,
  resolveReference,
  clipboardService,
}: EditorCopyOptions): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const isRichText = format !== "markdown" && format !== "html";
    const formatted =
      format === "markdown"
        ? formatEditorContentToMarkdown({ content, resolveReference })
        : formatEditorContentToHtml({
            content,
            resolveReference,
            options: { linkBracketedReferenceNumberOnly: isRichText },
          });
    const text = isRichText ? convertHtmlToPlainText(formatted) : formatted;
    const isShared = yield* shareEditorCopyContent({
      source: `editor-copy-${format}`,
      text,
      title: "Memex output",
    });
    if (isShared) return;
    yield* Effect.tryPromise({
      try: () =>
        isRichText
          ? clipboardService.copyRichContent({
              html: formatted,
              plainText: text,
            })
          : clipboardService.copyText(text),
      catch: (error) => error,
    });
  });
}
