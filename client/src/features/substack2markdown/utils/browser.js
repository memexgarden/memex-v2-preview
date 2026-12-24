import * as cheerio from "cheerio";
import { Effect, Schedule } from "effect";
import { XMLParser } from "fast-xml-parser";
import { marked } from "marked";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import Turndown from "turndown";
import {
  normalizeArtifactUrl,
  normalizeFeedUrl,
  normalizeSitemapUrl,
  parseUrl,
} from "./substack-urls.js";
import { toArray } from "./to-array.js";
import { looksLikeSubstackFeed, parseFeedItems } from "./substack-feed.js";

const DEFAULT_KEYWORDS = ["about", "archive", "podcast"];
const DEFAULT_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
};

function uniqueStrings(values) {
  return [
    ...new Set(
      values.filter((value) => typeof value === "string" && value.trim()),
    ),
  ];
}

class SubstackHttpError extends Error {
  constructor(status, url) {
    super(`HTTP ${status} fetching ${url}`);
    this.status = status;
  }
}

const call = (work) =>
  Effect.tryPromise({ try: work, catch: (error) => error });
const attempt = (work) => Effect.try({ try: work, catch: (error) => error });

// Waits about 2, 4, 8 and 16 seconds, each with up to 20% more or less.
const rateLimitDelays = Schedule.exponential("2 seconds").pipe(
  Schedule.jittered,
);

function collectLocs(node, locs = []) {
  if (!node || typeof node !== "object") {
    return locs;
  }

  if (typeof node.loc === "string") {
    locs.push(node.loc);
  } else if (Array.isArray(node.loc)) {
    locs.push(...node.loc.filter((item) => typeof item === "string"));
  }

  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        collectLocs(item, locs);
      }
    } else if (value && typeof value === "object") {
      collectLocs(value, locs);
    }
  }

  return locs;
}

function contentTextFromHtml(html) {
  return cheerio.load(html).text().replace(/\s+/g, " ").trim();
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function resolveImageUrl(url) {
  if (!url.startsWith("https://substackcdn.com/image/fetch/")) {
    return url;
  }

  const match = url.match(/\/(https?%3A%2F%2F.+)$/i);
  return match ? decodeURIComponent(match[1]) : url;
}

export function cleanLinkedImages(markdown) {
  return markdown.replace(/\[!\[(.*?)\]\((.*?)\)\]\(.*?\)/g, "![$1]($2)");
}

export function countImagesInMarkdown(markdown) {
  const cleaned = cleanLinkedImages(markdown);
  return [...cleaned.matchAll(/!\[.*?\]\((.*?)\)/g)].length;
}

export function isPostUrl(url) {
  const parsed = parseUrl(url);
  return parsed
    ? parsed.pathname.split("/").includes("p")
    : url.includes("/p/");
}

export function getPublicationUrl(url) {
  const parsed = new URL(url);
  return `${parsed.protocol}//${parsed.host}/`;
}

export function getPostSlug(url) {
  const parsed = parseUrl(url);
  const pathname = parsed ? parsed.pathname : url;
  const match = pathname.match(/\/p\/([^/?#]+)/);
  return match ? decodeURIComponent(match[1]) : "unknown_post";
}

export function extractMainPart(url) {
  const parsed = new URL(url);
  const parts = parsed.hostname.split(".");
  return parts[0] === "www" && parts.length > 1 ? parts[1] : parts[0];
}

export function getFilenameFromUrl(url, filetype = ".md") {
  const extension = filetype.startsWith(".") ? filetype : `.${filetype}`;
  const parsed = parseUrl(url);
  const pathname = parsed
    ? parsed.pathname
    : url.split("?")[0].replace(/\/$/, "");
  const lastPathPart = pathname.split("/").filter(Boolean).pop();
  const slug = decodeURIComponent(lastPathPart || "unknown_post").replace(
    /[<>:"/\\|?*]/g,
    "",
  );
  return `${slug || "unknown_post"}${extension}`;
}

export function htmlToMarkdown(htmlContent) {
  if (typeof htmlContent !== "string") {
    throw new TypeError("htmlContent must be a string");
  }

  const turndown = new Turndown({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
  });
  return turndown.turndown(htmlContent);
}

export function markdownToHtml(markdown) {
  return marked.parse(markdown);
}

export function combineMetadataAndContent({
  title,
  subtitle = "",
  date = "Date not found",
  author = "",
  coverImage = "",
  likeCount = "0",
  content,
  frontmatterFormat = "legacy",
}) {
  if (typeof title !== "string") {
    throw new TypeError("title must be a string");
  }
  if (typeof content !== "string") {
    throw new TypeError("content must be a string");
  }

  if (frontmatterFormat === "mdx") {
    const lines = ["---", `title: ${JSON.stringify(title)}`];
    if (subtitle) {
      lines.push(`subtitle: ${JSON.stringify(subtitle)}`);
    }
    lines.push(`date: ${JSON.stringify(date)}`);
    lines.push(`author: ${JSON.stringify(author)}`);
    if (coverImage) {
      lines.push(`image: ${JSON.stringify(coverImage)}`);
    }
    lines.push("---", "", content);
    return lines.join("\n");
  }

  let displayDate = date;
  if (date && date !== "Date not found") {
    const parsedDate = new Date(date);
    if (!Number.isNaN(parsedDate.getTime())) {
      displayDate = parsedDate.toLocaleDateString("en-US", {
        month: "short",
        day: "2-digit",
        year: "numeric",
        timeZone: "UTC",
      });
    }
  }

  let metadata = `# ${title}\n\n`;
  if (subtitle) {
    metadata += `## ${subtitle}\n\n`;
  }
  metadata += `**${displayDate}**\n\n`;
  metadata += `**Likes:** ${likeCount}\n\n`;
  return metadata + content;
}

export function extractPostData(htmlOrCheerio, url = "", options = {}) {
  const $ =
    typeof htmlOrCheerio === "function"
      ? htmlOrCheerio
      : cheerio.load(htmlOrCheerio);

  const titleElement = $("h1.post-title, h2").first();
  const title = titleElement.length ? titleElement.text().trim() : "Untitled";
  const subtitle = $("h3.subtitle, div.subtitle-HEEcLo").first().text().trim();

  let date = "";
  let author = "";
  let coverImage = "";
  let canonicalUrl = "";
  let description = "";

  canonicalUrl =
    $('link[rel="canonical"]').first().attr("href") ||
    $('meta[property="og:url"]').first().attr("content") ||
    "";
  description =
    $('meta[name="description"]').first().attr("content") ||
    $('meta[property="og:description"]').first().attr("content") ||
    "";

  for (const script of $('script[type="application/ld+json"]').toArray()) {
    const rawJson = $(script).text().trim();
    if (!rawJson) {
      continue;
    }

    try {
      const parsedJson = JSON.parse(rawJson);
      const jsonObjects = toArray(parsedJson);
      const metadata = jsonObjects.find(
        (item) => item && typeof item === "object" && item.datePublished,
      );
      if (!metadata) {
        continue;
      }

      if (metadata.datePublished) {
        const parsedDate = new Date(metadata.datePublished);
        date = Number.isNaN(parsedDate.getTime())
          ? ""
          : parsedDate.toISOString().slice(0, 10);
      }

      const authors = toArray(metadata.author);
      const firstAuthor = authors[0];
      if (firstAuthor && typeof firstAuthor === "object") {
        author = firstAuthor.name || "";
      } else if (typeof firstAuthor === "string") {
        author = firstAuthor;
      }

      const images = toArray(metadata.image);
      const firstImage = images[0];
      if (firstImage && typeof firstImage === "object") {
        coverImage = firstImage.url || "";
      } else if (typeof firstImage === "string") {
        coverImage = firstImage;
      }
      break;
    } catch {
      // Keep trying later ld+json blocks.
    }
  }

  const likeLabel = $("div.like-button-container button div.label")
    .first()
    .text()
    .trim();
  const likeCount = /^\d+$/.test(likeLabel) ? likeLabel : "0";
  const contentElement = $("div.available-content").first();
  const contentHtml = contentElement.length ? $.html(contentElement) : "";
  const contentMarkdown = htmlToMarkdown(contentHtml);

  const mdContent = combineMetadataAndContent({
    title,
    subtitle,
    date: date || "Date not found",
    author,
    coverImage,
    likeCount,
    content: contentMarkdown,
    frontmatterFormat: options.frontmatterFormat || "legacy",
  });

  return {
    title,
    subtitle,
    description,
    author,
    date: date || "Date not found",
    coverImage,
    likeCount,
    mdContent,
    hasContent: contentElement.length > 0,
    canonicalUrl,
    url,
  };
}

export function parseSubstackFeed(xml, publicationUrl) {
  const parsedFeed = parseFeedItems(xml);
  return {
    publicationUrl: getPublicationUrl(publicationUrl),
    publicationTitle: parsedFeed.publicationTitle,
    generator: parsedFeed.generator,
    items: parsedFeed.items,
  };
}

export function verifySubstackFeedXml(xml, publicationUrl) {
  try {
    const parsedFeed = parseFeedItems(xml);
    if (parsedFeed.items.length === 0) {
      return {
        ok: false,
        publicationUrl: getPublicationUrl(publicationUrl),
        reason: "Substack feed contains no posts",
      };
    }
    if (!looksLikeSubstackFeed(xml, publicationUrl, parsedFeed)) {
      return {
        ok: false,
        publicationUrl: getPublicationUrl(publicationUrl),
        publicationTitle: parsedFeed.publicationTitle,
        reason: "Feed does not look like a Substack publication",
      };
    }
    return {
      ok: true,
      publicationUrl: getPublicationUrl(publicationUrl),
      publicationTitle: parsedFeed.publicationTitle,
    };
  } catch (error) {
    return {
      ok: false,
      publicationUrl: getPublicationUrl(publicationUrl),
      reason:
        error instanceof Error
          ? error.message
          : "Failed to parse Substack feed",
    };
  }
}

export function verifySubstackPublication(input) {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const publicationUrl = yield* attempt(() => getPublicationUrl(input.url));
      const fetchImpl = input.fetchImpl || fetch;
      const response = yield* call(() =>
        fetchImpl(normalizeFeedUrl(publicationUrl), {
          headers: {
            accept: "application/rss+xml,application/xml,text/xml,*/*;q=0.8",
            ...(input.headers || {}),
          },
          credentials: input.credentials,
        }),
      );
      if (!response.ok) {
        return {
          ok: false,
          publicationUrl,
          reason: `Failed to fetch feed (status ${response.status})`,
        };
      }
      const xml = yield* call(() => response.text());
      return verifySubstackFeedXml(xml, publicationUrl);
    }),
  );
}

export function artifactFromHtml(params) {
  const post = extractPostData(params.html, params.url, {
    frontmatterFormat: params.frontmatterFormat || "legacy",
  });
  if (post.title === "Untitled" || !post.hasContent) {
    return null;
  }

  const feedItem = params.feedItem || {};
  const markdown = cleanLinkedImages(post.mdContent);
  const cleanedHtml = markdownToHtml(markdown);
  const canonicalUrl = normalizeArtifactUrl(
    firstString(post.canonicalUrl, feedItem.url, params.url),
    params.url,
  );

  return {
    url: normalizeArtifactUrl(params.url, params.url),
    canonicalUrl,
    title: post.title,
    subtitle: post.subtitle || undefined,
    description:
      firstString(post.description, feedItem.description) || undefined,
    author: firstString(post.author, feedItem.author) || undefined,
    publishedText: firstString(post.date, feedItem.publishedText) || undefined,
    coverImage: post.coverImage || undefined,
    likeCount: post.likeCount,
    markdown,
    cleanedHtml,
    cleanedText: contentTextFromHtml(cleanedHtml),
    externalId: firstString(feedItem.externalId, canonicalUrl) || undefined,
    sourceMetadata: {
      sourcePlatform: "substack",
      feedItem,
    },
  };
}

class SubstackArtifactScraper {
  constructor(options) {
    if (!options?.url) {
      throw new Error("A Substack url is required");
    }

    if (!["legacy", "mdx"].includes(options.frontmatterFormat || "legacy")) {
      throw new Error("frontmatterFormat must be 'legacy' or 'mdx'");
    }

    this.originalUrl = options.url;
    this.isSinglePost = isPostUrl(options.url);
    this.baseSubstackUrl = this.isSinglePost
      ? getPublicationUrl(options.url)
      : getPublicationUrl(options.url);
    this.writerName =
      options.writerName || extractMainPart(this.baseSubstackUrl);
    this.frontmatterFormat = options.frontmatterFormat || "legacy";
    this.fetchImpl = options.fetchImpl || fetch;
    this.credentials = options.credentials;
    this.headers = {
      ...DEFAULT_HEADERS,
      ...(options.headers || {}),
    };
    if (options.cookie) {
      this.headers.cookie = options.cookie;
    }
    this.keywords = options.keywords || DEFAULT_KEYWORDS;
    this.limit = options.limit ?? 0;
    this.since = options.since ?? null;
    this.mode =
      options.mode ||
      (this.isSinglePost ? "single-post" : this.since ? "delta" : "backfill");
  }

  fetchText(url, init = {}) {
    return Effect.gen({ self: this }, function* () {
      const response = yield* call(() =>
        this.fetchImpl(url, {
          ...init,
          credentials: this.credentials,
          headers: {
            ...this.headers,
            ...(init.headers || {}),
          },
        }),
      );
      if (!response.ok) {
        return yield* Effect.fail(new SubstackHttpError(response.status, url));
      }
      return yield* call(() => response.text());
    });
  }

  fetchFeed() {
    return this.fetchText(normalizeFeedUrl(this.baseSubstackUrl), {
      headers: {
        accept: "application/rss+xml,application/xml,text/xml,*/*;q=0.8",
      },
    }).pipe(
      Effect.flatMap((xml) =>
        attempt(() => parseSubstackFeed(xml, this.baseSubstackUrl)),
      ),
    );
  }

  fetchUrlsFromSitemapUrl(url, visited = new Set()) {
    return Effect.gen({ self: this }, function* () {
      const sitemapUrl = parseUrl(url);
      if (
        sitemapUrl?.origin !== new URL(this.baseSubstackUrl).origin ||
        visited.has(sitemapUrl.href) ||
        visited.size >= 100
      ) {
        return [];
      }
      visited.add(sitemapUrl.href);
      const xml = yield* this.fetchText(sitemapUrl.href, {
        redirect: "error",
        headers: { accept: "application/xml,text/xml,*/*;q=0.8" },
      });
      const { locs, isSitemapIndex } = yield* attempt(() => {
        const parsed = new XMLParser({ ignoreAttributes: false }).parse(xml);
        return {
          locs: collectLocs(parsed),
          isSitemapIndex: Boolean(parsed?.sitemapindex),
        };
      });
      const nestedSitemaps = isSitemapIndex
        ? locs
        : locs.filter((loc) => /sitemap/i.test(loc));
      if (nestedSitemaps.length === 0) return locs;
      const nested = yield* Effect.forEach(nestedSitemaps, (nestedUrl) =>
        this.fetchUrlsFromSitemapUrl(nestedUrl, visited),
      );
      return nested.flat();
    });
  }

  fetchUrlsFromSitemap() {
    return this.fetchUrlsFromSitemapUrl(
      normalizeSitemapUrl(this.baseSubstackUrl),
    ).pipe(
      Effect.map(uniqueStrings),
      Effect.orElseSucceed(() => []),
    );
  }

  fetchUrlsFromFeed() {
    return this.fetchFeed().pipe(
      Effect.map((feed) => feed.items.map((item) => item.url).filter(Boolean)),
      Effect.orElseSucceed(() => []),
    );
  }

  filterUrls(urls) {
    const root = new URL(this.baseSubstackUrl);
    return uniqueStrings(urls)
      .filter((url) => {
        const parsed = parseUrl(url);
        return (
          parsed &&
          parsed.hostname === root.hostname &&
          parsed.pathname.split("/").includes("p") &&
          this.keywords.every((keyword) => !parsed.pathname.includes(keyword))
        );
      })
      .map((url) => normalizeArtifactUrl(url, url));
  }

  getAllPostUrls() {
    return Effect.gen({ self: this }, function* () {
      if (this.mode === "single-post" || this.isSinglePost) {
        return [normalizeArtifactUrl(this.originalUrl, this.originalUrl)];
      }

      if (this.mode === "delta") {
        const feed = yield* this.fetchFeed();
        const sinceMs = this.since ? Date.parse(this.since) : Number.NaN;
        return feed.items
          .filter((item) => {
            if (!Number.isFinite(sinceMs)) return true;
            const publishedMs = item.publishedText
              ? Date.parse(item.publishedText)
              : Number.NaN;
            return Number.isFinite(publishedMs) ? publishedMs > sinceMs : true;
          })
          .map((item) => item.url);
      }

      const sitemapUrls = this.filterUrls(yield* this.fetchUrlsFromSitemap());
      return sitemapUrls.length > 0
        ? sitemapUrls
        : this.filterUrls(yield* this.fetchUrlsFromFeed());
    });
  }

  /** Reads one post, or null for a paid one. A rate-limited post is read at most five times. */
  getUrlHtml(url) {
    return this.fetchText(url).pipe(
      Effect.flatMap((html) =>
        attempt(() => {
          const $ = cheerio.load(html);
          const pre = $("body > pre").first().text().toLowerCase();
          if (pre.includes("too many requests")) {
            throw new SubstackHttpError(429, url);
          }
          return $("h2.paywall-title").length ? null : html;
        }),
      ),
      Effect.retry({
        while: (error) =>
          error instanceof SubstackHttpError && error.status === 429,
        times: 4,
        schedule: rateLimitDelays,
      }),
    );
  }

  scrapeArtifacts() {
    return Effect.gen({ self: this }, function* () {
      const feed = yield* this.fetchFeed().pipe(
        Effect.orElseSucceed(() => null),
      );
      const feedItemsByUrl = new Map(
        (feed?.items || []).flatMap((item) => [
          [item.url, item],
          [normalizeArtifactUrl(item.url, item.url), item],
        ]),
      );
      const urls = yield* this.getAllPostUrls();
      const targetSaves =
        this.limit > 0 ? this.limit : Number.POSITIVE_INFINITY;
      const artifacts = [];
      const skipped = [];
      let attempted = 0;

      for (const url of urls) {
        if (artifacts.length >= targetSaves) break;
        attempted += 1;
        const html = yield* this.getUrlHtml(url);
        if (html === null) {
          skipped.push({ url, reason: "premium_or_inaccessible" });
          continue;
        }

        const artifact = yield* attempt(() =>
          artifactFromHtml({
            html,
            url,
            feedItem:
              feedItemsByUrl.get(url) ||
              feedItemsByUrl.get(normalizeArtifactUrl(url, url)),
            frontmatterFormat: this.frontmatterFormat,
          }),
        );
        if (!artifact) {
          skipped.push({ url, reason: "extraction_failed" });
          continue;
        }
        artifacts.push(artifact);
      }

      return {
        publicationUrl: this.baseSubstackUrl,
        publicationTitle: feed?.publicationTitle,
        mode: this.mode,
        totalUrls: urls.length,
        attempted,
        saved: artifacts.length,
        skipped,
        artifacts,
      };
    });
  }
}

export async function scrapeSubstackArtifacts(options) {
  return runBoundaryEffect(
    new SubstackArtifactScraper(options).scrapeArtifacts(),
  );
}
