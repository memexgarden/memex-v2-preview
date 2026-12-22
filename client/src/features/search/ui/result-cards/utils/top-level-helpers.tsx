import "../result-card-content.css";
import { ExtUIContextType } from "@/ui-scripts/types";
import { type ReactNode } from "react";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";
import type { ImageUrlRuntimeConfig } from "@app/common/services/runtime-config";
import {
  ChatThreadEntity,
  ContentEntity,
  ImageContentEntity,
  PageEntity,
  SubstackPostEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import { getAnonymousUserColor } from "@/features/ui-theme/user-colors";
import { extractMemexReferenceIdsFromJSONContent } from "@app/common/features/annotations/util/reference-content-ids";
import {
  getChatMessageEditorContent,
  getChatMessageMemexMetadata,
} from "@app/common/features/ai-chat/utils/chat-thread-messages";
import Icon from "@/features/icons/icon";
import { IconSource } from "@/features/icons/types";
import { SPECIAL_TAG_TYPE_TO_NAME } from "@app/common/features/page-interactions/constants";
import { TweetContentEntity } from "@app/common/features/page-interactions/types";
import { detectContentType } from "@/utils/page-interactions";
import { type ShortcutActionId } from "@app/common/features/users/types";
import { decodeHTML } from "@app/common/utils/html-utils";
import { createContext } from "react";
import { buildLoadedContentEntityCacheEntries } from "@/ui-scripts/content-entity-cache";
import {
  FAVICON_IMAGE_CACHE_TTL_MS,
  getFaviconCandidateSources,
} from "../../../utils";
import { SearchResultEntity } from "../../search-container/logic";
import { SearchSnippet } from "../../search-container/search-logic-types";
import { SHRUNK_TEXT_LINES_WITH_MEDIA } from "../constants";
import { resolveEntityFromCache } from "../logic";
import { CachedImage } from "../../content-types/image";
import { isCollectionReferenceId } from "./annotation-reference-helpers";
import {
  BookmarkIcon,
  FileTextIcon,
  GlobeIcon,
  HeartIcon,
  PenIcon,
  Repeat2Icon,
  UsersIcon,
} from "@/features/icons";

export {
  getAnnotationEditorReferenceIds,
  getAnnotationReferencedContentMeasurementKey,
  getAnnotationResultContentReadinessKey,
  isCollectionReferenceId,
  mergeReferenceIds,
} from "./annotation-reference-helpers";
export const STABLE_NOOP = () => {};
export const SOCIAL_OR_VIDEO_PENDING_IMPORT_TYPES = new Set([
  "youtube",
  "youtubeChannel",
  "twitter",
  "twitterProfile",
  "reddit",
  "subreddit",
  "facebook",
  "tiktok",
  "rumble",
  "rumbleChannel",
  "instagram",
  "instagramProfile",
  "linkedin",
  "pinterest",
]);
export const RESULT_CARD_MENU_SHORTCUT_ACTION_IDS = new Set<ShortcutActionId>([
  "savePage",
  "createHighlight",
  "showNotes",
  "askAi",
  "addTag",
  "showTranscript",
]);
export const SPECIAL_TAG_TYPE_TO_ICON = {
  like: HeartIcon,
  retweet: Repeat2Icon,
  bookmark: BookmarkIcon,
  post: PenIcon,
  following: UsersIcon,
  follower: UsersIcon,
} satisfies Record<keyof typeof SPECIAL_TAG_TYPE_TO_NAME, IconSource>;
export {
  AnnotationAuthorIdentity,
  buildPublicProfileFallbackFromUserRecord,
} from "./annotation-author-identity";
export type SearchResultPreviewMode = "chunks" | "original-content";
export const getUserAvatarFallbackColor = (userId: string): string => {
  return getAnonymousUserColor(userId);
};
export const getPendingImportSkeletonVariant = (
  url: string,
): "web" | "social-video" =>
  SOCIAL_OR_VIDEO_PENDING_IMPORT_TYPES.has(detectContentType(url))
    ? "social-video"
    : "web";
export const getChatThreadFirstMessageReferenceContentId = (
  entity: ChatThreadEntity,
): string | null => {
  const firstMessageReferenceId = entity.messages
    ?.flatMap((message) => {
      const metadata = getChatMessageMemexMetadata(message);
      const editorContent = getChatMessageEditorContent(message);
      return [
        ...(metadata?.reference_content_entity_ids ?? []),
        ...(editorContent
          ? extractMemexReferenceIdsFromJSONContent(editorContent)
          : []),
      ];
    })
    .find((referenceId) => !isCollectionReferenceId(referenceId));
  const firstReferenceId =
    firstMessageReferenceId ??
    entity.reference_content_ids?.find(
      (referenceId) => !isCollectionReferenceId(referenceId),
    );
  if (!firstReferenceId) {
    return null;
  }
  return firstReferenceId;
};
const ReferenceHeaderFaviconLoadingFallback = () => (
  <GlobeIcon size="18px" className="shrink-0 opacity-45" />
);
export const ReferenceHeaderIcon = ({
  entity,
  bgModules,
  runtimeConfig,
}: {
  entity: ContentEntity;
  bgModules?: ExtUIContextType["bgModules"];
  runtimeConfig: ImageUrlRuntimeConfig;
}) => {
  if (entity.type === "pdf") {
    return <FileTextIcon size="22px" className="shrink-0" />;
  }
  if (
    entity.type === "book" ||
    (entity.type === "audiobook" &&
      (entity.source_identity === "kindle" || entity.kindle != null))
  ) {
    return <Icon icon="kindleMonochrome" size="22px" />;
  }
  if (
    entity.type === "youtube" ||
    entity.type === "youtubeShorts" ||
    entity.type === "youtubeChannel"
  ) {
    return <Icon icon="youtubeLogo" size="22px" originalImage />;
  }
  const faviconCandidates = getFaviconCandidateSources(entity, runtimeConfig);
  if (!faviconCandidates.src && faviconCandidates.fallbackSrcs.length === 0) {
    return null;
  }
  return (
    <CachedImage
      src={faviconCandidates.src}
      fallbackSrcs={faviconCandidates.fallbackSrcs}
      retryUnavailable={{
        maxAttempts: 5,
        intervalMs: 5_000,
      }}
      retryUnavailableFallbackSrcs={
        faviconCandidates.retryUnavailableFallbackSrcs
      }
      maxAgeMs={FAVICON_IMAGE_CACHE_TTL_MS}
      component="img"
      loadingFallback={<ReferenceHeaderFaviconLoadingFallback />}
      bgModules={bgModules}
      className="size-4.5"
    />
  );
};
export const getCanonicalImageId = (
  entity: ImageContentEntity & {
    contentEntityId?: string;
  },
): string => entity.contentEntityId ?? entity.id;
export const getStoredWebPreviewAssetContentId = (
  entity: (PageEntity | SubstackPostEntity) & {
    content_id?: string;
    contentEntityId?: string;
  },
): string => entity.content_id ?? entity.contentEntityId ?? entity.id;
export const getResultCardSnippets = (params: {
  propsSnippets?: SearchSnippet[];
}): SearchSnippet[] | undefined => params.propsSnippets;
export const hasTwitterQuoteReference = (entity: ContentEntity): boolean =>
  entity.type === "twitter" &&
  typeof (entity as TweetContentEntity).quote_tweet === "string" &&
  (entity as TweetContentEntity).quote_tweet!.trim().length > 0;
export const estimateTweetTextLineCount = (text: string): number =>
  text
    .split(/\n+/)
    .reduce(
      (lineCount, line) =>
        lineCount + Math.max(1, Math.ceil(line.trim().length / 56)),
      0,
    );
export const getTweetDisplayText = (entity: TweetContentEntity): string =>
  decodeHTML(entity.text)
    ?.replace(/https:\/\/t\.co\/\w+/g, "")
    .trim() ?? "";
export const getMissingTwitterQuoteTweetContentId = (params: {
  entity: ContentEntity;
  contentEntitiesById: Record<string, ContentEntity>;
}): string | null => {
  if (!hasTwitterQuoteReference(params.entity)) {
    return null;
  }
  const quoteTweetContentId = (params.entity as TweetContentEntity).quote_tweet;
  if (!quoteTweetContentId) {
    return null;
  }
  const quotedTweetEntity = resolveEntityFromCache(
    params.contentEntitiesById,
    quoteTweetContentId,
  );
  return quotedTweetEntity?.type === "twitter" ? null : quoteTweetContentId;
};
export const buildContentEntityCacheMap = (
  entities: ContentEntity[],
): Record<string, ContentEntity> =>
  Object.fromEntries(buildLoadedContentEntityCacheEntries(entities));
export const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
export const QUOTE_TWEET_ROOT_TEXT_LINE_CLAMP = SHRUNK_TEXT_LINES_WITH_MEDIA;
export const shouldShowResultCardUnsortedPill = (params: {
  hasTags: boolean;
  disableActions?: boolean;
  uploadStatusPill: React.ReactNode;
  isFakeEntity: boolean;
  isCompletedPendingImage: boolean;
}): boolean =>
  !params.disableActions &&
  !params.hasTags &&
  params.uploadStatusPill == null &&
  (!params.isFakeEntity || params.isCompletedPendingImage);
export const PLACEHOLDER_YOUTUBE_PUBLISHED_AT_WINDOW_MS = 300000;
export const isLikelyPlaceholderYoutubePublishedAt = (
  entity: YoutubeContentEntity,
): boolean => {
  if (
    typeof entity.published_at !== "number" ||
    !Number.isFinite(entity.published_at)
  ) {
    return true;
  }
  const createdAt = entity.created_at;
  if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) {
    return false;
  }
  return (
    Math.abs(entity.published_at - createdAt) <=
    PLACEHOLDER_YOUTUBE_PUBLISHED_AT_WINDOW_MS
  );
};
export const trimNonEmptyString = (
  value?: string | null,
): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};
export const getDisplayHost = (url: string | undefined): string | undefined => {
  const trimmed = trimNonEmptyString(url);
  if (!trimmed) {
    return undefined;
  }
  const withProtocol = /^(?:[a-z][a-z\d+\-.]*:)?\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    return new URL(withProtocol).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
};
export const getMatchedSearchChunks = (
  chunkMatches?: SearchResultEntity["searchChunkMatches"],
) => {
  if (!chunkMatches?.length) {
    return [];
  }
  return chunkMatches.flatMap((context) =>
    context.chunks.filter(
      (chunk) => chunk.id === context.matchedSourceContentId,
    ),
  );
};
export const getMatchedMediaIndices = (
  chunkMatches?: SearchResultEntity["searchChunkMatches"],
): Set<number> => {
  const mediaIndices = new Set<number>();
  for (const chunk of getMatchedSearchChunks(chunkMatches)) {
    const metadata =
      chunk.metadata != null && typeof chunk.metadata === "object"
        ? (chunk.metadata as {
            media_index?: unknown;
          })
        : {};
    if (
      typeof metadata.media_index === "number" &&
      Number.isFinite(metadata.media_index)
    ) {
      mediaIndices.add(metadata.media_index);
    }
  }
  return mediaIndices;
};
export const hasImageBackedChunkMatch = (
  chunkMatches?: SearchResultEntity["searchChunkMatches"],
): boolean =>
  getMatchedSearchChunks(chunkMatches).some((chunk) => {
    if (chunk.type === "image_description") {
      return true;
    }
    const metadata =
      chunk.metadata != null && typeof chunk.metadata === "object"
        ? (chunk.metadata as {
            media_index?: unknown;
          })
        : {};
    return (
      typeof metadata.media_index === "number" &&
      Number.isFinite(metadata.media_index)
    );
  });
export type ResultCardAnnotationHydrationState =
  "idle" | "running" | "success" | "partial-error";
export interface QuotedTweetExpansionState {
  canExpandQuotedTweet: boolean;
  shouldExpandQuotedTweet: boolean;
}

const DEFAULT_QUOTED_TWEET_EXPANSION_STORE: LogicStateStore<QuotedTweetExpansionState> =
  {
    state: {
      canExpandQuotedTweet: true,
      shouldExpandQuotedTweet: false,
    },
    subscribe: () => () => {},
  };

export const QuotedTweetExpansionContext = createContext<
  LogicStateStore<QuotedTweetExpansionState>
>(DEFAULT_QUOTED_TWEET_EXPANSION_STORE);
