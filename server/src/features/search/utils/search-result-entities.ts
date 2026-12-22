import type {
  ContentEntity,
  TiktokContentEntity,
  TweetContentEntity,
} from "@app/common/features/page-interactions/types";
import type { SearchResultProjection } from "@app/common/features/search/logic";
import type { SearchMediaIntentFilters } from "@app/common/features/search/types";
import { normalizeTiktokMediaEntries } from "@app/common/features/tiktok/utils/media";
import { normalizeTwitterMediaEntries } from "@app/common/features/twitter/types";
import {
  extractTwitterVideoMediaEntries,
  extractTwitterImageMediaEntries,
} from "@app/common/features/twitter/utils/media";

const STREAM_RESULT_ENTITY_OMITTED_FIELDS = [
  "article_body",
  "comments",
  "computed",
  "full_text",
  "html",
  "image_analysis",
  "messages",
] as const;

export const stripTranscriptPayloadFromEntity = (
  entity: ContentEntity,
): ContentEntity => {
  const stripTranscript = (value: Record<string, unknown>) => {
    const { transcript: _transcript, ...withoutTranscript } = value;
    return withoutTranscript;
  };
  const rawMedia =
    entity.type === "tiktok"
      ? normalizeTiktokMediaEntries(entity as TiktokContentEntity)
      : getContentEntityValue(entity, "media");
  const media = Array.isArray(rawMedia)
    ? rawMedia.map((entry) => {
        if (!entry || typeof entry !== "object") {
          return entry;
        }
        const strippedEntry = stripTranscript(entry as Record<string, unknown>);
        return Array.isArray(strippedEntry.segments)
          ? {
              ...strippedEntry,
              segments: strippedEntry.segments.map((segment) =>
                segment && typeof segment === "object"
                  ? stripTranscript(segment as Record<string, unknown>)
                  : segment,
              ),
            }
          : strippedEntry;
      })
    : undefined;
  const rawTakes = getContentEntityValue(entity, "takes");
  const takes = Array.isArray(rawTakes)
    ? rawTakes.map((take) =>
        take && typeof take === "object"
          ? stripTranscript(take as Record<string, unknown>)
          : take,
      )
    : undefined;

  if (!media && !takes) {
    return entity;
  }

  return {
    ...entity,
    ...(media ? { media } : {}),
    ...(takes ? { takes } : {}),
  } as ContentEntity;
};

export const stripTranscriptPayloadsFromResults = (
  results: ContentEntity[] | undefined,
): ContentEntity[] => (results ?? []).map(stripTranscriptPayloadFromEntity);

export const compactSearchResultEntity = <T extends ContentEntity>(
  entity: T,
): T => {
  const compactEntity = { ...entity };
  for (const field of STREAM_RESULT_ENTITY_OMITTED_FIELDS) {
    Reflect.deleteProperty(compactEntity, field);
  }

  if ("media" in compactEntity && Array.isArray(compactEntity.media)) {
    return {
      ...compactEntity,
      media: compactEntity.media.map((media) => {
        if (!media || typeof media !== "object") {
          return media;
        }

        const compactMedia = { ...media };
        Reflect.deleteProperty(compactMedia, "description");
        Reflect.deleteProperty(compactMedia, "segments");
        Reflect.deleteProperty(compactMedia, "transcript");
        return compactMedia;
      }),
    };
  }

  return compactEntity;
};

export const compactCachedSessionEntity = <T extends ContentEntity>(
  entity: T,
): T =>
  compactSearchResultEntity(stripTranscriptPayloadFromEntity(entity) as T);

export const normalizeTwitterEntityMedia = <T extends ContentEntity>(
  entity: T,
): T => {
  if (entity.type !== "twitter") {
    return entity;
  }

  return {
    ...entity,
    media: normalizeTwitterMediaEntries(entity.media),
  } as T;
};

export const normalizeTiktokEntityMedia = <T extends ContentEntity>(
  entity: T,
): T => {
  if (entity.type !== "tiktok") {
    return entity;
  }

  return {
    ...entity,
    media: normalizeTiktokMediaEntries(entity),
  } as T;
};

const hasTwitterVideos = (entity: TweetContentEntity): boolean =>
  extractTwitterVideoMediaEntries(entity).length > 0;

const hasTwitterImages = (entity: TweetContentEntity): boolean =>
  extractTwitterImageMediaEntries(entity).length > 0;

export const applySearchMediaIntentFilters = (
  results: ContentEntity[],
  mediaIntent?: SearchMediaIntentFilters,
): ContentEntity[] => {
  if (!mediaIntent) {
    return results;
  }

  return results.filter((entity) => {
    if (entity.type !== "twitter") {
      return true;
    }

    const tweet = entity as TweetContentEntity;
    if (mediaIntent.twitterHasVideo && !hasTwitterVideos(tweet)) {
      return false;
    }
    if (mediaIntent.twitterHasImage && !hasTwitterImages(tweet)) {
      return false;
    }

    return true;
  });
};

export const getContentEntityValue = (
  entity: ContentEntity,
  key: string,
): unknown => (entity as unknown as Record<string, unknown>)[key];

export function getStringEntityValue(
  entity: ContentEntity,
  keys: string[],
): string | undefined {
  for (const key of keys) {
    const value = getContentEntityValue(entity, key);
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return undefined;
}

export const rankedContentIdsByResultId = (
  results: ContentEntity[],
): Record<string, string> =>
  Object.fromEntries(
    results.flatMap((result) => {
      const contentId = getContentEntityValue(result, "contentId");
      return typeof contentId === "string"
        ? [[result.id, contentId] as const]
        : [];
    }),
  );

export const usesCompactPageEntities = (
  compactCards: boolean | undefined,
  projection: SearchResultProjection,
): boolean => compactCards === true && !projection.includeFields?.length;

// The counter belongs to the reader's library entry, never to the shared
// document. Consume it before projection and don't expose it in the response.
export function collectSocialTarget<T extends ContentEntity>(
  entity: T,
  targets: Map<string, string>,
  contentId: string,
  resultId: string,
): T {
  if (!("backlink_count" in entity)) return entity;
  if (typeof entity.backlink_count === "number" && entity.backlink_count > 0) {
    targets.set(contentId, resultId);
  }
  const clean = { ...entity };
  Reflect.deleteProperty(clean, "backlink_count");
  return clean;
}
