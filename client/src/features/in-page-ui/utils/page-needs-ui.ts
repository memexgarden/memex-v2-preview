import { isUrlOnDomain } from "@app/common/features/core/utils/url-utils/url-host";
import { isMemexUrl } from "@/features/core/utils/memex-url-utils";

/** Memex adds its own buttons to these sites, or reads their posts. */
const SITES_WITH_MEMEX_BUTTONS = [
  "arxiv.org",
  "facebook.com",
  "instagram.com",
  "linkedin.com",
  "reddit.com",
  "tiktok.com",
  "twitter.com",
  "x.com",
  "youtu.be",
  "youtube.com",
];

/**
 * Whether the page needs the in-page UI from the start, as far as its address
 * and document tell. The background knows the other reasons.
 */
export function pageNeedsUi(page: Pick<Window, "location" | "document">) {
  const { href, hostname, pathname } = page.location;
  return (
    isUrlOnDomain(href, SITES_WITH_MEMEX_BUTTONS) ||
    // The Memex pages, the tutorial and local or tunnelled Memex servers.
    isMemexUrl(href) ||
    // The Kindle import reads the notebook there.
    hostname.startsWith("read.amazon.") ||
    pathname === "/auth/extension-pairing" ||
    // The page offers to take tools from extensions.
    (page.document as { modelContext?: unknown }).modelContext != null
  );
}
