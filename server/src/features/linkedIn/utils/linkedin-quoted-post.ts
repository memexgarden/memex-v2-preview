import {
  areLinkedInPostIdentitiesEqual,
  getLinkedInActivityPostUrlFromValue,
} from "./activity-url";
import { getHtmlAttribute } from "./linkedin-json-ld";

function isResharedPostTag(tag: string): boolean {
  return (
    getHtmlAttribute(tag, "data-test-id") === "feed-reshare-content" ||
    getHtmlAttribute(tag, "aria-label")?.toLowerCase() === "reshared post" ||
    getHtmlAttribute(tag, "class")?.includes("feed-reshare-content") === true
  );
}

function extractResharedPostUrlFromHtml(html: string): string | undefined {
  const articleRegex = /<article\b[^>]*>/gi;
  for (const match of html.matchAll(articleRegex)) {
    const tag = match[0] ?? "";
    if (!isResharedPostTag(tag)) {
      continue;
    }

    for (const attributeName of ["data-attributed-urn", "data-activity-urn"]) {
      const quotedPostUrl = getLinkedInActivityPostUrlFromValue(
        getHtmlAttribute(tag, attributeName),
      );
      if (quotedPostUrl) {
        return quotedPostUrl;
      }
    }
  }

  return undefined;
}

function getPrimaryPostQuoteSearchHtml(html: string): string {
  const relatedPostsSectionIndex = html.search(
    /<section\b(?=[^>]*\brelated-posts\b)[^>]*>/i,
  );
  if (relatedPostsSectionIndex >= 0) {
    return html.slice(0, relatedPostsSectionIndex);
  }

  const relatedPostsHeadingIndex = html.search(
    /<h2\b[^>]*>\s*More Relevant Posts\s*<\/h2>/i,
  );
  if (relatedPostsHeadingIndex >= 0) {
    return html.slice(0, relatedPostsHeadingIndex);
  }

  return html;
}

function extractMiniUpdateQuotedPostUrlFromHtml(
  html: string,
): string | undefined {
  const anchorRegex = /<a\b[^>]*>/gi;
  for (const match of html.matchAll(anchorRegex)) {
    const tag = match[0] ?? "";
    const className = getHtmlAttribute(tag, "class");
    if (
      className?.includes(
        "update-components-mini-update-v2__link-to-details-page",
      ) !== true
    ) {
      continue;
    }

    const quotedPostUrl = getLinkedInActivityPostUrlFromValue(
      getHtmlAttribute(tag, "href"),
    );
    if (quotedPostUrl) {
      return quotedPostUrl;
    }
  }

  return undefined;
}

export function extractQuotedLinkedInPostUrl(params: {
  html: string;
  requestUrl: string;
  postIdentity: string;
}): string | undefined {
  const quoteSearchHtml = getPrimaryPostQuoteSearchHtml(params.html);
  const resharedPostUrl = extractResharedPostUrlFromHtml(quoteSearchHtml);
  if (resharedPostUrl) {
    return resharedPostUrl;
  }

  const miniUpdatePostUrl =
    extractMiniUpdateQuotedPostUrlFromHtml(quoteSearchHtml);
  if (
    miniUpdatePostUrl &&
    !areLinkedInPostIdentitiesEqual(miniUpdatePostUrl, params.requestUrl) &&
    !areLinkedInPostIdentitiesEqual(miniUpdatePostUrl, params.postIdentity)
  ) {
    return miniUpdatePostUrl;
  }

  return undefined;
}
