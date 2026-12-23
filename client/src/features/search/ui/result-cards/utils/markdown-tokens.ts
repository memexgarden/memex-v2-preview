import type { Token, Tokens } from "marked";
import { escapeInlineHtml } from "../highlighted-text";

export function removeLeadingImageToken(tokens: Token[]): Token[] {
  const firstContentTokenIndex = tokens.findIndex(
    (token) => token.type !== "space",
  );

  if (firstContentTokenIndex === -1) {
    return tokens;
  }

  const firstContentToken = tokens[firstContentTokenIndex];
  if (!isStandaloneLeadingImageToken(firstContentToken)) {
    return tokens;
  }

  return tokens.filter((_, index) => index !== firstContentTokenIndex);
}

function isStandaloneLeadingImageToken(token: Token): boolean {
  if (token.type === "paragraph") {
    return isImageOnlyTokenGroup(getTokenChildren(token));
  }

  if (token.type === "html") {
    return isStandaloneImageHtml(token.raw);
  }

  return false;
}

function isImageOnlyTokenGroup(tokens: Token[]): boolean {
  const nonWhitespaceTokens = tokens.filter((token) => {
    if (
      (token.type === "text" || token.type === "escape") &&
      typeof token.text === "string"
    ) {
      return token.text.trim().length > 0;
    }

    return token.type !== "space";
  });

  return (
    nonWhitespaceTokens.length === 1 &&
    (nonWhitespaceTokens[0]?.type === "image" ||
      (nonWhitespaceTokens[0]?.type === "html" &&
        isStandaloneImageHtml(nonWhitespaceTokens[0].raw)))
  );
}

function isStandaloneImageHtml(html: string): boolean {
  const trimmedHtml = html.trim();
  if (!trimmedHtml.length) {
    return false;
  }

  if (typeof DOMParser === "undefined") {
    return /^<img\b/i.test(trimmedHtml);
  }

  const parsed = new DOMParser().parseFromString(
    `<body>${trimmedHtml}</body>`,
    "text/html",
  );
  const firstElement = parsed.body.firstElementChild;

  if (
    firstElement instanceof HTMLImageElement &&
    parsed.body.childElementCount === 1 &&
    parsed.body.textContent?.trim() === ""
  ) {
    return true;
  }

  if (
    firstElement instanceof HTMLParagraphElement &&
    parsed.body.childElementCount === 1 &&
    firstElement.childElementCount === 1 &&
    firstElement.firstElementChild instanceof HTMLImageElement &&
    firstElement.textContent?.trim() === ""
  ) {
    return true;
  }

  return false;
}

export function getInlineTokenText(tokens?: Token[]): string | null {
  if (!tokens?.length) {
    return null;
  }

  const text = tokens
    .map((token) => {
      if ("tokens" in token && Array.isArray(token.tokens)) {
        return getInlineTokenText(token.tokens) ?? "";
      }

      if (token.type === "br") {
        return "\n";
      }

      if ("text" in token && typeof token.text === "string") {
        return token.text;
      }

      return "";
    })
    .join("");

  return text.length > 0 ? text : null;
}

export function getTokenChildren(token: { tokens?: Token[] }): Token[] {
  return Array.isArray(token.tokens) ? token.tokens : [];
}

export function collectInlineHtmlFragment(
  tokens: Token[],
  startIndex: number,
): { html: string; endIndex: number } | null {
  const firstToken = tokens[startIndex];

  if (firstToken?.type !== "html" || firstToken.block) {
    return null;
  }

  let html = firstToken.raw;
  let depth = getInlineHtmlDepthDelta(firstToken.raw);

  if (depth === 0) {
    return { html, endIndex: startIndex };
  }

  for (let index = startIndex + 1; index < tokens.length; index += 1) {
    const token = tokens[index];

    if (token.type === "html" && !token.block) {
      html += token.raw;
      depth += getInlineHtmlDepthDelta(token.raw);

      if (depth <= 0) {
        return { html, endIndex: index };
      }

      continue;
    }

    if (isInlineHtmlCompatibleToken(token)) {
      html += getRawInlineHtmlContent(token);
      continue;
    }

    return null;
  }

  return { html, endIndex: startIndex };
}

function isInlineHtmlCompatibleToken(
  token: Token,
): token is Tokens.Text | Tokens.Escape | Tokens.Codespan | Tokens.Br {
  return (
    token.type === "text" ||
    token.type === "escape" ||
    token.type === "codespan" ||
    token.type === "br"
  );
}

function getRawInlineHtmlContent(
  token: Tokens.Text | Tokens.Escape | Tokens.Codespan | Tokens.Br,
): string {
  switch (token.type) {
    case "br":
      return "<br />";

    case "codespan":
      return `<code>${escapeInlineHtml(token.text)}</code>`;

    default:
      return escapeInlineHtml(token.text);
  }
}

function getInlineHtmlDepthDelta(raw: string): number {
  const trimmed = raw.trim();

  if (!trimmed.startsWith("<") || trimmed.startsWith("<!--")) {
    return 0;
  }

  if (/^<\s*\//.test(trimmed)) {
    return -1;
  }

  if (trimmed.endsWith("/>")) {
    return 0;
  }

  const tagMatch = trimmed.match(/^<\s*([a-z0-9-]+)/i);
  const tagName = tagMatch?.[1]?.toLowerCase();

  if (
    tagName == null ||
    [
      "area",
      "base",
      "br",
      "col",
      "embed",
      "hr",
      "img",
      "input",
      "link",
      "meta",
      "param",
      "source",
      "track",
      "wbr",
    ].includes(tagName)
  ) {
    return 0;
  }

  return 1;
}
