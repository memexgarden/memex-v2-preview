import type { SocialPostMediaEntry } from "@app/common/features/page-interactions/types";
import {
  getContentIdForUrl,
  getLinkedInProfileIdFromUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import {
  isRecord,
  hasJsonLdType,
  getFirstStringFromValue,
  getNumberField,
  getStringField,
  type JsonLdRecord,
} from "./linkedin-json-ld";

export function normalizeUrlValue(
  value: string,
  baseUrl: string,
): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = new URL(trimmed, baseUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return null;
    }
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeExternalUrl(
  value: string | null | undefined,
): string | null {
  if (!value?.trim()) {
    return null;
  }

  try {
    const parsed = new URL(value.trim());
    parsed.hash = "";
    parsed.search = "";
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    const normalized = parsed.toString().toLowerCase();
    return getLinkedInProfileIdFromUrl(normalized)
      ? getContentIdForUrl(normalized)
      : normalized;
  } catch {
    return value.trim().toLowerCase();
  }
}

function collectUrlsFromValue(value: unknown, baseUrl: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();

  const addUrl = (candidate: string | null) => {
    if (!candidate) {
      return;
    }
    const normalized = normalizeUrlValue(candidate, baseUrl);
    if (!normalized || seen.has(normalized)) {
      return;
    }
    seen.add(normalized);
    urls.push(normalized);
  };

  const visit = (candidate: unknown): void => {
    if (typeof candidate === "string") {
      addUrl(candidate);
      return;
    }
    if (Array.isArray(candidate)) {
      candidate.forEach(visit);
      return;
    }
    if (!isRecord(candidate)) {
      return;
    }
    for (const field of ["url", "contentUrl", "thumbnailUrl"]) {
      visit(candidate[field]);
    }
  };

  visit(value);
  return urls;
}

function collectVideoEntries(
  value: unknown,
  baseUrl: string,
): SocialPostMediaEntry[] {
  const entries: SocialPostMediaEntry[] = [];
  const seen = new Set<string>();

  const visit = (candidate: unknown): void => {
    if (Array.isArray(candidate)) {
      candidate.forEach(visit);
      return;
    }
    if (!isRecord(candidate)) {
      return;
    }

    const isVideo = hasJsonLdType(candidate["@type"], "VideoObject");
    const originalUrl = getFirstStringFromValue(
      candidate.contentUrl ?? candidate.embedUrl ?? candidate.url,
    );
    const normalizedOriginalUrl = originalUrl
      ? normalizeUrlValue(originalUrl, baseUrl)
      : null;

    if (isVideo && normalizedOriginalUrl && !seen.has(normalizedOriginalUrl)) {
      seen.add(normalizedOriginalUrl);
      const thumbnailUrl = getFirstStringFromValue(
        candidate.thumbnailUrl ?? candidate.thumbnail ?? candidate.image,
      );
      const normalizedThumbnailUrl = thumbnailUrl
        ? normalizeUrlValue(thumbnailUrl, baseUrl)
        : null;
      entries.push({
        type: "video",
        original_url: normalizedOriginalUrl,
        ...(normalizedThumbnailUrl
          ? {
              thumbnail: {
                type: "image",
                original_url: normalizedThumbnailUrl,
              },
            }
          : {}),
      });
    }

    visit(candidate.video);
    visit(candidate.associatedMedia);
    visit(candidate.hasPart);
  };

  visit(value);
  return entries;
}

export function deriveLinkedInHandle(
  profileUrl: string | null,
): string | undefined {
  if (!profileUrl) {
    return undefined;
  }

  try {
    const parsed = new URL(profileUrl);
    const parts = parsed.pathname
      .split("/")
      .map((part) => decodeURIComponent(part.trim()))
      .filter(Boolean);
    const typedProfileIndex = parts.findIndex((part) =>
      ["in", "company", "school"].includes(part.toLowerCase()),
    );
    const handle =
      typedProfileIndex >= 0
        ? parts[typedProfileIndex + 1]
        : parts[parts.length - 1];
    return handle?.trim() || undefined;
  } catch {
    return undefined;
  }
}

export function getAuthorRecord(posting: JsonLdRecord): JsonLdRecord | null {
  for (const author of [posting.author, posting.creator, posting.publisher]) {
    if (Array.isArray(author)) {
      const record = author.find(isRecord);
      if (record) {
        return record;
      }
      continue;
    }
    if (isRecord(author)) {
      return author;
    }
  }

  return null;
}

export function getAuthorFollowerCount(
  author: JsonLdRecord | null,
): number | null {
  if (!author) {
    return null;
  }

  const directFollowerCount = getNumberField(author, "followerCount");
  if (directFollowerCount != null) {
    return directFollowerCount;
  }

  const stats = Array.isArray(author.interactionStatistic)
    ? author.interactionStatistic
    : [author.interactionStatistic];
  for (const stat of stats) {
    if (!isRecord(stat)) {
      continue;
    }
    const interactionName = `${
      getFirstStringFromValue(stat.interactionType) ?? ""
    } ${getFirstStringFromValue(stat.name) ?? ""}`.toLowerCase();
    if (!interactionName.includes("follow")) {
      continue;
    }
    const count = getNumberField(stat, "userInteractionCount");
    if (count != null) {
      return count;
    }
  }

  return null;
}

export function getPublishedAt(posting: JsonLdRecord): number | undefined {
  const value =
    getStringField(posting, "datePublished") ??
    getStringField(posting, "dateCreated") ??
    getStringField(posting, "uploadDate");
  if (!value) {
    return undefined;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function buildPostMedia(
  posting: JsonLdRecord,
  baseUrl: string,
): SocialPostMediaEntry[] {
  const imageEntries = collectUrlsFromValue(
    posting.image ?? posting.imageUrl,
    baseUrl,
  ).map((url): SocialPostMediaEntry => ({
    type: "image",
    original_url: url,
  }));

  const videoSource = hasJsonLdType(
    posting["@type"] ?? posting.type,
    "VideoObject",
  )
    ? [posting, posting.video, posting.associatedMedia, posting.hasPart]
    : (posting.video ?? posting.associatedMedia ?? posting.hasPart);
  const videoEntries = collectVideoEntries(videoSource, baseUrl);

  const seen = new Set<string>();
  return [...imageEntries, ...videoEntries].filter((entry) => {
    const key = `${entry.type}:${entry.original_url ?? ""}`;
    if (!entry.original_url || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export function buildComputedFields(
  posting: JsonLdRecord,
): Record<string, unknown> {
  const computed: Record<string, unknown> = {
    source: "linkedin-public-json-ld",
  };

  const commentCount = getNumberField(posting, "commentCount");
  if (commentCount != null) {
    computed.comment_count = commentCount;
  }

  if (posting.interactionStatistic !== undefined) {
    computed.interaction_statistic = posting.interactionStatistic;
  }

  return computed;
}
