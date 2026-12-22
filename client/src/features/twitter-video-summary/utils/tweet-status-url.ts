import { getTweetIdFromUrl } from "@app/common/features/social-media/utils/twitter-url";
import { getTweetUrlFromElement } from "@/features/social-media/utils/extract-twitter-metadata";
import { SUMMARY_BUTTON_CLASS } from "./summary-button-search";

export function resolveTweetUrlForButton(params: {
  article: Element;
  button: HTMLButtonElement;
}): string | null {
  const tweetUrlFromContainingArticle = getTweetUrlFromElement(params.button);
  const normalizedContainingArticleTweetUrl = tweetUrlFromContainingArticle
    ? parseStatusUrl(tweetUrlFromContainingArticle)
    : null;
  const statusUrls = getUniqueStatusUrls(params.article);
  if (statusUrls.length === 0) {
    return normalizedContainingArticleTweetUrl;
  }

  const hasMultipleVideos = params.article.querySelectorAll("video").length > 1;
  if (!hasMultipleVideos) {
    return normalizedContainingArticleTweetUrl ?? statusUrls[0] ?? null;
  }

  const summaryButtons = Array.from(
    params.article.querySelectorAll<HTMLButtonElement>(
      `.${SUMMARY_BUTTON_CLASS}`,
    ),
  );
  const buttonIndex = summaryButtons.indexOf(params.button);
  if (buttonIndex === 0) {
    return statusUrls[1] ?? statusUrls[0] ?? null;
  }
  if (buttonIndex === 1) {
    return statusUrls[0] ?? null;
  }

  return statusUrls[0] ?? null;
}

function getUniqueStatusUrls(article: Element): string[] {
  const seenTweetIds = new Set<string>();
  const urls: string[] = [];

  for (const link of Array.from(
    article.querySelectorAll<HTMLAnchorElement>("a[href]"),
  )) {
    const statusUrl = parseStatusUrl(link.getAttribute("href") ?? link.href);
    if (!statusUrl) {
      continue;
    }

    const tweetId = getTweetIdFromUrl(statusUrl);
    if (!tweetId || seenTweetIds.has(tweetId)) {
      continue;
    }

    seenTweetIds.add(tweetId);
    urls.push(statusUrl);
  }

  return urls;
}

function parseStatusUrl(href: string): string | null {
  try {
    const url = new URL(href, window.location.href);
    const hostname = url.hostname.toLowerCase();
    if (
      hostname !== "x.com" &&
      hostname !== "twitter.com" &&
      !hostname.endsWith(".x.com") &&
      !hostname.endsWith(".twitter.com")
    ) {
      return null;
    }

    if (!url.pathname.includes("/status/")) {
      return null;
    }

    const tweetId = getTweetIdFromUrl(url.toString());
    if (!tweetId) {
      return null;
    }

    const pathSegments = url.pathname.split("/").filter(Boolean);
    const statusIndex = pathSegments.indexOf("status");
    if (statusIndex <= 0) {
      return null;
    }

    const statusOwnerPath = pathSegments.slice(0, statusIndex).join("/");
    return `https://x.com/${statusOwnerPath}/status/${tweetId}`;
  } catch {
    return null;
  }
}
