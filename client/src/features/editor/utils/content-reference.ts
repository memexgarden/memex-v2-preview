import { getContentEntityReferenceIds } from "@app/common/features/page-interactions/types";
import { getChatMessageMemexMetadata } from "@app/common/features/ai-chat/types";
import type {
  AnnotationEntity,
  ChatThreadEntity,
  ImageContentEntity,
  SubstackPublicationContentEntity,
  YoutubeChannelContentEntity,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  TAG_REFERENCE_PREFIX,
  VIEW_REFERENCE_PREFIX,
  parsePrefixedReferenceId,
} from "@app/common/features/annotations/types";
import { getAnnotationReferenceContentIds } from "@app/common/features/core/utils/content/reference-content-ids";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import { getContentEntityUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import {
  getReferenceContentTitle,
  pickFirstNonEmptyString,
} from "./reference-display-title";
import {
  getCanonicalEntityId,
  resolveYoutubeVideoId,
} from "./reference-entity-ids";
import type {
  ReferenceDisplayData,
  ResolvedReference,
  ResolveEntityByAnyId,
} from "./reference-runtime-types";

/** A reference to a view, a tag or the whole library, by its reserved ID. */
export const resolveNamedReference = ({
  contentId,
  readTag,
  readView,
}: Pick<ReferenceDisplayData, "readTag" | "readView"> & {
  contentId: string;
}): ResolvedReference | null => {
  const resolved = (
    referenceType: ResolvedReference["referenceType"],
    data: Record<string, unknown>,
  ): ResolvedReference => ({
    data,
    referenceType,
    contentIdToUse: contentId,
    content: null,
  });
  const referencedViewId = contentId
    ? parsePrefixedReferenceId(contentId, VIEW_REFERENCE_PREFIX)
    : null;
  const referencedTagId = contentId
    ? parsePrefixedReferenceId(contentId, TAG_REFERENCE_PREFIX)
    : null;

  if (referencedViewId) {
    const view = readView(referencedViewId);
    return resolved("view", {
      title: view?.title ?? "View",
      favicon: view?.favicon,
    });
  } else if (referencedTagId) {
    const tag = readTag(referencedTagId);
    return resolved("tag", {
      title: tag?.name ?? "Tag",
      tagId: referencedTagId,
    });
  } else if (contentId === "everythingMemex") {
    return resolved("page", {
      title: "Everything you saved",
    });
  }
  return null;
};

/** What a reference to a saved item, a note or a chat shows. */
export const resolveContentReference = ({
  contentId,
  attrs,
  runtimeConfig,
  userId,
  resolver,
  resolveEntityByAnyId,
}: Pick<
  ReferenceDisplayData,
  "attrs" | "runtimeConfig" | "userId" | "resolver"
> & {
  contentId: string;
  resolveEntityByAnyId: ResolveEntityByAnyId;
}): ResolvedReference => {
  let data: ResolvedReference["data"] = null;
  let referenceType: ResolvedReference["referenceType"] = null;
  let contentIdToUse: string | undefined = contentId;
  let content = resolveEntityByAnyId(contentIdToUse);
  contentIdToUse = getCanonicalEntityId(content, contentId) ?? contentId;
  if (content?.type === "annotation") {
    const annotationContent = content as AnnotationEntity;
    contentIdToUse = getCanonicalEntityId(content, content.id) ?? content.id;
    const referenceContent = getAnnotationReferenceContentIds({
      annotationContent: annotationContent.content,
      relatedContentIds: getContentEntityReferenceIds(
        resolver.getReferencesForContentEntityId(annotationContent.id)
          ?.contentEntityIds,
      ),
    })[0];
    if (!referenceContent) {
      data = {
        highlight: annotationContent.text ?? "",
      };
      referenceType = "annotation";
    } else {
      content = resolveEntityByAnyId(referenceContent);
      data = {
        highlight: annotationContent.text,
        url: (content as unknown as { url?: string })?.url,
      };
      referenceType = "annotation";
    }
  } else if (content?.type === "web" || content?.type === "pdf") {
    data = {
      title: getReferenceContentTitle(content),
    };
    referenceType = "page";
  } else if (content?.type === "youtube" || content?.type === "youtubeShorts") {
    const youtubeContent = content as YoutubeVideoLikeContentEntity;
    data = {
      title: getReferenceContentTitle(content),
      youtubeId: resolveYoutubeVideoId(
        youtubeContent.external_id,
        youtubeContent.url,
        youtubeContent.id,
      ),
    };
    referenceType = "youtube";
  } else if (content?.type === "reddit") {
    data = {
      title: getReferenceContentTitle(content),
    };
    referenceType = "reddit";
  } else if (content?.type === "linkedin") {
    data = {
      title: getReferenceContentTitle(content),
    };
    referenceType = "linkedin";
  } else if (content?.type === "facebook") {
    data = {
      title: getReferenceContentTitle(content),
    };
    referenceType = "page";
  } else if (content?.type === "twitter") {
    data = {
      title: getReferenceContentTitle(content),
      type: "twitter",
    };
    referenceType = "twitter";
  } else if (content?.type === "twitterProfile") {
    data = {
      title: getReferenceContentTitle(content),
      type: "twitter",
    };
    referenceType = "twitter";
  } else if (content?.type === "substackPublication") {
    const publicationEntity = content as SubstackPublicationContentEntity;
    const publicationUrl = pickFirstNonEmptyString(
      publicationEntity.site_url,
      publicationEntity.feed_url,
    );
    data = {
      title: getReferenceContentTitle(content),
      url: publicationUrl,
      favicon: publicationUrl,
    };
    referenceType = "page";
  } else if (content?.type === "youtubeChannel") {
    const channelEntity = content as YoutubeChannelContentEntity;
    data = {
      title: getReferenceContentTitle(content),
      url: getContentEntityUrl(channelEntity, runtimeConfig),
      favicon: "https://www.youtube.com",
    };
    referenceType = "youtube";
  } else if (content?.type === "tiktok") {
    data = {
      title: getReferenceContentTitle(content),
    };
    referenceType = "page";
  } else if (content?.type === "chatThread") {
    const chatThread = content as ChatThreadEntity;
    const chatMessageNumber =
      attrs.chatMessageNumber ??
      (attrs.chatMessageId != null
        ? (() => {
            const legacyMessageId = Number(attrs.chatMessageId);
            const threadMessageIndex =
              chatThread.messages?.findIndex(
                (message) =>
                  message.id === attrs.chatMessageId ||
                  (Number.isFinite(legacyMessageId) &&
                    getChatMessageMemexMetadata(message)?.legacy_message_id ===
                      legacyMessageId),
              ) ?? -1;
            return threadMessageIndex >= 0 ? threadMessageIndex + 1 : undefined;
          })()
        : undefined);
    data = {
      title:
        attrs.chatMessageId != null && chatMessageNumber != null
          ? `${chatThread.title ?? "Chat Thread"} · Message ${chatMessageNumber}`
          : (chatThread.title ?? "Chat Thread"),
      chatMessageId: attrs.chatMessageId,
      chatMessageNumber,
    };
    referenceType =
      attrs.chatMessageId != null ? "chat-message" : "chat-thread";
  } else if (content?.type === "transcribedMedia") {
    data = {
      title: getReferenceContentTitle(content),
    };
    referenceType = "page";
  } else if (content?.type === "image") {
    const imageContent = content as ImageContentEntity;
    const imageIdToUse =
      getCanonicalEntityId(imageContent, imageContent.id) ?? imageContent.id;
    data = {
      imageId: imageIdToUse,
      imageUrl: userId
        ? getPublicImageUrl(
            {
              userId,
              imageId: imageIdToUse,
            },
            runtimeConfig,
          )
        : undefined,
      comment: imageContent.description ?? "",
    };
    referenceType = "image";
  }

  return { data, referenceType, contentIdToUse, content };
};
