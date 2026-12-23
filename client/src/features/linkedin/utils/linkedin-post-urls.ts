const LINKEDIN_POST_URN_PATTERN = /^urn:li:(activity|share|ugcPost):\d+$/i;
const LINKEDIN_DETAIL_POST_URN_PATTERN =
  /^urn:li:(activity|share|ugcPost):\d+$/i;
const LINKEDIN_POST_SLUG_PATTERN =
  /(?:^|[-/])(activity|share|ugcPost)-(\d+)(?:[-/?#]|$)/i;
const LINKEDIN_POST_CONTAINER_SELECTOR =
  "article, .feed-shared-update-v2, .occludable-update";
const LINKEDIN_RESHARED_POST_SELECTOR =
  '[data-test-id="feed-reshare-content"], article[aria-label="Reshared post"], .feed-reshare-content';

function getPostUrnFromValue(
  value: string | null | undefined,
): string | undefined {
  const match = value?.match(/urn:li:(activity|share|ugcPost):\d+/i);
  const urn = match?.[0];
  if (urn && LINKEDIN_DETAIL_POST_URN_PATTERN.test(urn)) {
    return urn;
  }

  const slugMatch = value?.match(LINKEDIN_POST_SLUG_PATTERN);
  if (!slugMatch?.[1] || !slugMatch[2]) {
    return undefined;
  }

  const urnType =
    slugMatch[1].toLowerCase() === "ugcpost"
      ? "ugcPost"
      : slugMatch[1].toLowerCase();
  return `urn:li:${urnType}:${slugMatch[2]}`;
}

function getPostUrnFromHref(
  deps: LinkedInPageDeps,
  href: string,
): string | undefined {
  try {
    const url = new URL(href, deps.document.location.origin);
    return getPostUrnFromValue(decodeURIComponent(url.pathname));
  } catch {
    return undefined;
  }
}

export function buildPostUrl(targetUrn: string): string {
  return `https://www.linkedin.com/feed/update/${targetUrn}/`;
}

export function getCurrentPostDetailUrn(
  deps: LinkedInPageDeps,
): string | undefined {
  return getPostUrnFromHref(deps, deps.document.location.href);
}

export function getTargetUrnFromEmbedMenuItem(
  deps: LinkedInPageDeps,
  menuItem: HTMLElement,
): string | undefined {
  if (menuItem instanceof HTMLAnchorElement) {
    const href = menuItem.getAttribute("href") ?? menuItem.href;
    try {
      const url = new URL(href, deps.document.location.origin);
      const targetUrn = url.searchParams.get("targetUrn");
      if (!targetUrn || !LINKEDIN_POST_URN_PATTERN.test(targetUrn)) {
        return undefined;
      }

      return targetUrn;
    } catch {
      return undefined;
    }
  }

  return undefined;
}

export function getQuotedPostUrlForMenuItem(
  deps: LinkedInPageDeps,
  menuItem: HTMLElement,
  targetUrn: string,
): string | undefined {
  const root = getPostSearchRoot(deps, menuItem, targetUrn);
  if (!root || !("querySelectorAll" in root)) {
    return undefined;
  }

  const resharedPostUrl = getResharedPostUrl(root, targetUrn);
  if (resharedPostUrl) {
    return resharedPostUrl;
  }

  const targetPostUrl = buildPostUrl(targetUrn);
  for (const selector of [
    'a.update-components-mini-update-v2__link-to-details-page[href*="/feed/update/urn:li:"]',
    'a[href*="/feed/update/urn:li:"]',
  ]) {
    for (const link of root.querySelectorAll<HTMLAnchorElement>(selector)) {
      const quotedUrn = getPostUrnFromHref(
        deps,
        link.getAttribute("href") ?? link.href,
      );
      if (!quotedUrn || quotedUrn === targetUrn) {
        continue;
      }

      const quotedPostUrl = buildPostUrl(quotedUrn);
      if (quotedPostUrl === targetPostUrl) {
        continue;
      }

      return quotedPostUrl;
    }
  }

  return undefined;
}

function getPostSearchRoot(
  deps: LinkedInPageDeps,
  menuItem: HTMLElement,
  targetUrn: string,
): ParentNode | null {
  const closestPost = menuItem.closest(LINKEDIN_POST_CONTAINER_SELECTOR);
  if (closestPost) {
    return closestPost;
  }

  for (const candidate of deps.document.querySelectorAll<Element>(
    LINKEDIN_POST_CONTAINER_SELECTOR,
  )) {
    if (candidate.outerHTML.includes(targetUrn)) {
      return candidate;
    }
  }

  return null;
}

function getResharedPostUrl(
  root: ParentNode,
  targetUrn: string,
): string | undefined {
  if (!("querySelectorAll" in root)) {
    return undefined;
  }

  for (const element of root.querySelectorAll<HTMLElement>(
    LINKEDIN_RESHARED_POST_SELECTOR,
  )) {
    for (const attributeName of ["data-attributed-urn", "data-activity-urn"]) {
      const quotedUrn = getPostUrnFromValue(
        element.getAttribute(attributeName),
      );
      if (!quotedUrn || quotedUrn === targetUrn) {
        continue;
      }

      return buildPostUrl(quotedUrn);
    }
  }

  return undefined;
}

export interface LinkedInPageDeps {
  document: Document;
}
