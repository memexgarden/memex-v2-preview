import type {
  ContentEntity,
  AnnotationEntity,
  PageEntity,
  TweetContentEntity,
  RedditContentEntity,
} from "@app/common/features/page-interactions/types";
import type { CachedContentEntity } from "@/features/core/utils/content-entity-cache";
import type { SearchResultEntity } from "../types";
import { getAnnotationTitle } from "../ui/utils/safe-content";

export const isRenderableSearchResultEntity = (
  entity: ContentEntity,
): boolean => entity.type !== "image" || !entity.is_reference;

export const isPersistedContentEntity = (
  entity: CachedContentEntity | ContentEntity,
): entity is ContentEntity =>
  entity.type !== "annotation" || typeof entity.text === "string";

export const getSearchResultContentEntityId = (
  entity: SearchResultEntity,
): string => entity.id;

export const getSearchEntityTitle = (entity: ContentEntity): string => {
  if (entity.type === "annotation") {
    return getAnnotationTitle(entity as AnnotationEntity);
  }
  if (
    entity.type === "web" ||
    entity.type === "substack" ||
    entity.type === "pdf" ||
    entity.type === "youtube" ||
    entity.type === "youtubeShorts"
  ) {
    return (entity as PageEntity).title || (entity as PageEntity).url;
  }
  if (entity.type === "twitter" || entity.type === "reddit") {
    return (entity as TweetContentEntity | RedditContentEntity).text;
  }
  if (entity.type === "twitterProfile") {
    return (
      entity.author_name ||
      entity.description ||
      entity.author_handle ||
      entity.id
    );
  }
  if (entity.type === "youtubeChannel") {
    return entity.title || entity.description || entity.id;
  }
  return entity.id;
};
