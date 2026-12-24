import { Effect } from "effect";
import type {
  YoutubeVideoContentType,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import {
  extractYoutubeIdFromUrl,
  isYoutubeShortsUrl,
} from "@app/common/features/social-media/utils/youtube-url";
import type {
  ViewerBackendResolveParams,
  ViewerDocumentResolution,
} from "../types";

export type YoutubeViewerDocument = {
  videoId: string;
};

function getYoutubeSourceUrl(
  entity: Pick<YoutubeVideoLikeContentEntity, "url" | "external_id">,
): string | null {
  const sourceUrl = entity.url?.trim();
  if (sourceUrl) {
    return sourceUrl;
  }

  const videoId = entity.external_id?.trim();
  return videoId ? `https://www.youtube.com/watch?v=${videoId}` : null;
}

async function buildUnsavedYoutubeViewerEntity(params: {
  videoId: string;
  sourceUrl: string;
}): Promise<YoutubeVideoLikeContentEntity & { unsaved: true }> {
  const now = Date.now();
  const contentType: YoutubeVideoContentType = isYoutubeShortsUrl(
    params.sourceUrl,
  )
    ? "youtubeShorts"
    : "youtube";

  return {
    id: await mapSharedContentIdDeterministic({
      type: "youtube",
      externalId: params.videoId,
    }),
    type: contentType,
    external_id: params.videoId,
    url: params.sourceUrl,
    title: "",
    description: "",
    published_at: now,
    created_at: now,
    updated_at: now,
    unsaved: true,
  };
}

function getYoutubeVideoId(params: {
  entity?: Pick<YoutubeVideoLikeContentEntity, "external_id" | "url"> | null;
  sourceUrl: string;
}): string | null {
  const entityVideoId = params.entity?.external_id?.trim();
  return entityVideoId || extractYoutubeIdFromUrl(params.sourceUrl) || null;
}

async function buildYoutubeViewerDocument(
  params: ViewerBackendResolveParams,
): Promise<
  ViewerDocumentResolution<YoutubeVideoLikeContentEntity, YoutubeViewerDocument>
> {
  if (
    params.contentEntity?.type === "youtube" ||
    params.contentEntity?.type === "youtubeShorts"
  ) {
    const sourceUrl = getYoutubeSourceUrl(params.contentEntity);
    if (!sourceUrl) {
      throw new Error("Saved YouTube viewer page is missing a source URL");
    }

    const videoId = getYoutubeVideoId({
      entity: params.contentEntity,
      sourceUrl,
    });
    if (!videoId) {
      throw new Error("Saved YouTube viewer page is missing a video id");
    }

    return {
      status: "resolved",
      resolvedDocument: {
        entity: params.contentEntity,
        sourceUrl,
        document: { videoId },
      },
    };
  }

  const sourceUrl = params.url?.trim();
  if (!sourceUrl) {
    throw new Error(
      "YouTube viewer requires either a saved YouTube entity or a URL",
    );
  }

  const videoId = extractYoutubeIdFromUrl(sourceUrl);
  if (!videoId) {
    throw new Error("YouTube viewer URL is missing a video id");
  }

  return {
    status: "resolved",
    resolvedDocument: {
      entity: await buildUnsavedYoutubeViewerEntity({
        videoId,
        sourceUrl,
      }),
      sourceUrl,
      document: { videoId },
    },
  };
}

export function resolveYoutubeViewerDocument(
  params: ViewerBackendResolveParams,
): Effect.Effect<
  ViewerDocumentResolution<
    YoutubeVideoLikeContentEntity,
    YoutubeViewerDocument
  >,
  unknown
> {
  return Effect.tryPromise({
    try: () => buildYoutubeViewerDocument(params),
    catch: (error) => error,
  });
}
