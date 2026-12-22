import type {
  AvatarMediaEntry,
  LinkedInCompanyContentEntity,
  LinkedInContentEntity,
  LinkedInProfileContentEntity,
} from "@app/common/features/page-interactions/types";
import { getLinkedInActivityIdFromValue } from "../utils/activity-url";
import {
  LinkedInPublicPostFetchError,
  type LinkedInPublicPostFailureReason,
  type LinkedInServiceInterface,
} from "../types";
import {
  decodeHtmlEntities,
  extractJsonLdScriptBodies,
  extractMetaContent,
  flattenJsonLdNodes,
  getFirstStringFromValue,
  getStringField,
  hasJsonLdType,
  parseJsonLdBodies,
} from "../utils/linkedin-json-ld";
import {
  buildComputedFields,
  buildPostMedia,
  deriveLinkedInHandle,
  getAuthorFollowerCount,
  getAuthorRecord,
  getPublishedAt,
  normalizeExternalUrl,
  normalizeUrlValue,
} from "../utils/linkedin-posting-fields";
import { extractQuotedLinkedInPostUrl } from "../utils/linkedin-quoted-post";

export {
  LINKEDIN_PUBLIC_POST_ERROR_CODE,
  LINKEDIN_PUBLIC_POST_ERROR_MESSAGE,
  LinkedInPublicPostFetchError,
  type LinkedInPublicPostFailureReason,
} from "../types";
type LinkedInPostSaveEntity = Partial<LinkedInContentEntity> & {
  type: "linkedin";
  external_id: string;
  text: string;
};
type LinkedInProfileSaveEntity = Partial<LinkedInProfileContentEntity> & {
  type: "linkedinProfile";
  external_id: string;
  title: string;
  author_name: string;
};

export interface LinkedInPostSaveData {
  entity: LinkedInPostSaveEntity;
  profile?: LinkedInProfileSaveEntity;
  quotedPostUrl?: string;
}

export type LinkedInProfileSaveData = LinkedInProfileSaveEntity;
export type LinkedInCompanySaveData = Partial<LinkedInCompanyContentEntity> & {
  type: "linkedinCompany";
  external_id: string;
  title: string;
  url: string;
  canonical_url: string;
};

const UNAVAILABLE_MARKERS = [
  "this page doesn't exist",
  "this page does not exist",
  "this page isn’t available",
  "this page isn't available",
  "content isn’t available",
  "content isn't available",
  "content is unavailable",
  "post is unavailable",
  "page not found",
];

function createPublicPostError(params: {
  reason: LinkedInPublicPostFailureReason;
  status?: number;
  url?: string;
  cause?: unknown;
}): LinkedInPublicPostFetchError {
  return new LinkedInPublicPostFetchError(params);
}

function normalizeLinkedInPostUrl(input: string): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch (error) {
    throw createPublicPostError({ reason: "invalid-url", cause: error });
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw createPublicPostError({
      reason: "invalid-url",
      url: input,
    });
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname !== "linkedin.com" && !hostname.endsWith(".linkedin.com")) {
    throw createPublicPostError({
      reason: "non-linkedin-url",
      url: input,
    });
  }

  parsed.hash = "";
  return parsed.toString();
}

function stripHtmlForMarkerSearch(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function htmlHasUnavailableMarker(html: string): boolean {
  const text = stripHtmlForMarkerSearch(html);
  return UNAVAILABLE_MARKERS.some((marker) => text.includes(marker));
}

export function extractLinkedInPostSaveDataFromHtml(params: {
  url: string;
  html: string;
}): LinkedInPostSaveData {
  const url = normalizeLinkedInPostUrl(params.url);
  const html = params.html;
  if (!html.trim()) {
    throw createPublicPostError({ reason: "empty-response", url });
  }

  const jsonLdBodies = extractJsonLdScriptBodies(html);
  if (jsonLdBodies.length === 0) {
    throw createPublicPostError({
      reason: htmlHasUnavailableMarker(html)
        ? "unavailable-marker"
        : "missing-json-ld",
      url,
    });
  }

  const { parsed, malformedCount } = parseJsonLdBodies(jsonLdBodies);
  const nodes = parsed.flatMap(flattenJsonLdNodes);
  const posting =
    nodes.find((node) =>
      hasJsonLdType(node["@type"] ?? node.type, "SocialMediaPosting"),
    ) ??
    nodes.find((node) =>
      hasJsonLdType(node["@type"] ?? node.type, "VideoObject"),
    );

  if (!posting) {
    throw createPublicPostError({
      reason:
        malformedCount === jsonLdBodies.length
          ? "malformed-json-ld"
          : htmlHasUnavailableMarker(html)
            ? "unavailable-marker"
            : "missing-social-media-posting",
      url,
    });
  }

  const articleBody =
    getStringField(posting, "articleBody") ??
    getStringField(posting, "text") ??
    getStringField(posting, "description");
  if (!articleBody) {
    throw createPublicPostError({
      reason: "missing-article-body",
      url,
    });
  }

  const headline =
    getStringField(posting, "headline") ??
    getStringField(posting, "name") ??
    articleBody.split(/\s+/).slice(0, 12).join(" ");
  const rawPostIdentity =
    getStringField(posting, "@id") ??
    getStringField(posting, "id") ??
    getStringField(posting, "url");
  const normalizedPostIdentity = rawPostIdentity
    ? normalizeUrlValue(rawPostIdentity, url)
    : null;
  const embedPostIdentity = normalizeUrlValue(
    getStringField(posting, "embedUrl") ?? "",
    url,
  );
  const postIdentity =
    normalizedPostIdentity ??
    getLinkedInActivityIdFromValue(embedPostIdentity) ??
    getLinkedInActivityIdFromValue(url) ??
    normalizeUrlValue(getStringField(posting, "contentUrl") ?? "", url) ??
    url;
  const author = getAuthorRecord(posting);
  const authorName = author ? getStringField(author, "name") : null;
  const rawAuthorUrl = author
    ? getFirstStringFromValue(author.url ?? author["@id"])
    : null;
  const authorUrl = rawAuthorUrl
    ? normalizeExternalUrl(normalizeUrlValue(rawAuthorUrl, url))
    : null;
  const authorHandle = deriveLinkedInHandle(authorUrl);
  const authorId =
    normalizeExternalUrl(
      author ? getFirstStringFromValue(author["@id"]) : null,
    ) ??
    authorUrl ??
    authorHandle;
  const authorAvatarUrl = author
    ? normalizeUrlValue(
        getFirstStringFromValue(author.image ?? author.imageUrl) ?? "",
        authorUrl ?? url,
      )
    : null;
  const authorFollowerCount = getAuthorFollowerCount(author);
  const ogDescription = extractMetaContent(html, [
    "og:description",
    "twitter:description",
    "description",
  ]);
  const media = buildPostMedia(posting, url);
  const quotedPostUrl = extractQuotedLinkedInPostUrl({
    html,
    requestUrl: url,
    postIdentity,
  });

  const publishedAt = getPublishedAt(posting);
  const entity: LinkedInPostSaveEntity = {
    type: "linkedin",
    external_id: `linkedIn:${postIdentity}`,
    url,
    title: headline,
    headline,
    text: articleBody,
    article_body: articleBody,
    ...(ogDescription ? { og_description: ogDescription } : {}),
    ...(authorName ? { author_name: authorName } : {}),
    ...(authorHandle ? { author_handle: authorHandle } : {}),
    ...(authorId ? { author_id: authorId } : {}),
    ...(authorUrl ? { author_url: authorUrl } : {}),
    ...(authorAvatarUrl ? { author_avatar_url: authorAvatarUrl } : {}),
    ...(authorFollowerCount != null
      ? { author_follower_count: authorFollowerCount }
      : {}),
    ...(publishedAt != null ? { published_at: publishedAt } : {}),
    ...(media.length > 0 ? { media } : {}),
    computed: buildComputedFields(posting),
  };

  const profileExternalId = authorUrl ?? authorId;
  const profileMedia: AvatarMediaEntry[] = authorAvatarUrl
    ? [{ type: "avatar", original_url: authorAvatarUrl }]
    : [];
  const profile =
    profileExternalId && authorName
      ? ({
          type: "linkedinProfile",
          external_id: profileExternalId,
          title: authorName,
          author_name: authorName,
          ...(authorHandle ? { author_handle: authorHandle } : {}),
          ...(authorId ? { author_id: authorId } : {}),
          ...(authorUrl ? { url: authorUrl } : {}),
          ...(authorAvatarUrl ? { author_avatar_url: authorAvatarUrl } : {}),
          ...(authorFollowerCount != null
            ? { follower_count: authorFollowerCount }
            : {}),
          ...(profileMedia.length > 0 ? { media: profileMedia } : {}),
        } satisfies LinkedInProfileSaveEntity)
      : undefined;

  return {
    entity,
    ...(profile ? { profile } : {}),
    ...(quotedPostUrl ? { quotedPostUrl } : {}),
  };
}

export function extractLinkedInProfileSaveDataFromHtml(params: {
  url: string;
  html: string;
}): LinkedInProfileSaveData {
  const url = normalizeLinkedInPostUrl(params.url);
  const html = params.html;
  if (!html.trim()) {
    throw createPublicPostError({ reason: "empty-response", url });
  }

  const jsonLdBodies = extractJsonLdScriptBodies(html);
  if (jsonLdBodies.length === 0) {
    throw createPublicPostError({
      reason: htmlHasUnavailableMarker(html)
        ? "unavailable-marker"
        : "missing-json-ld",
      url,
    });
  }

  const { parsed, malformedCount } = parseJsonLdBodies(jsonLdBodies);
  const profile = parsed
    .flatMap(flattenJsonLdNodes)
    .find((node) => hasJsonLdType(node["@type"] ?? node.type, "Person"));
  if (!profile) {
    throw createPublicPostError({
      reason:
        malformedCount === jsonLdBodies.length
          ? "malformed-json-ld"
          : "missing-social-media-posting",
      url,
    });
  }

  const authorName = getStringField(profile, "name");
  const rawProfileUrl = getFirstStringFromValue(
    profile.url ?? profile.sameAs ?? profile["@id"],
  );
  const profileUrl = normalizeExternalUrl(
    rawProfileUrl ? normalizeUrlValue(rawProfileUrl, url) : url,
  );
  if (!authorName || !profileUrl) {
    throw createPublicPostError({
      reason: "missing-social-media-posting",
      url,
    });
  }

  const authorHandle = deriveLinkedInHandle(profileUrl);
  const authorAvatarUrl = normalizeUrlValue(
    getFirstStringFromValue(profile.image ?? profile.imageUrl) ?? "",
    profileUrl,
  );
  const description =
    getStringField(profile, "description") ??
    extractMetaContent(html, [
      "og:description",
      "twitter:description",
      "description",
    ]) ??
    undefined;
  const followerCount = getAuthorFollowerCount(profile);
  const media: AvatarMediaEntry[] = authorAvatarUrl
    ? [{ type: "avatar", original_url: authorAvatarUrl }]
    : [];

  return {
    type: "linkedinProfile",
    external_id: profileUrl,
    title: authorName,
    author_name: authorName,
    ...(authorHandle ? { author_handle: authorHandle } : {}),
    author_id: profileUrl,
    url: profileUrl,
    ...(description ? { description } : {}),
    ...(authorAvatarUrl ? { author_avatar_url: authorAvatarUrl } : {}),
    ...(followerCount != null ? { follower_count: followerCount } : {}),
    ...(media.length > 0 ? { media } : {}),
  };
}

export async function getLinkedInPostSaveData(
  inputUrl: string,
  service: LinkedInServiceInterface,
): Promise<LinkedInPostSaveData> {
  const url = normalizeLinkedInPostUrl(inputUrl);
  return service.fetchPublicPost(url);
}

export async function getLinkedInCompanySaveData(
  inputUrl: string,
  service: LinkedInServiceInterface,
): Promise<LinkedInCompanySaveData> {
  const url = normalizeLinkedInPostUrl(inputUrl);
  return service.fetchPublicCompany(url);
}

export async function getLinkedInProfileSaveData(
  inputUrl: string,
  service: LinkedInServiceInterface,
): Promise<LinkedInProfileSaveData> {
  const url = normalizeLinkedInPostUrl(inputUrl);
  const html = await service.fetchPublicPostHtml(url);
  return extractLinkedInProfileSaveDataFromHtml({ url, html });
}
