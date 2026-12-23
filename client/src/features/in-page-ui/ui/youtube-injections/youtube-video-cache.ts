import type {
  ContentEntity,
  YoutubeContentEntity,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import type { VideoPlayer } from "@/features/video/types";
import { isYoutubeVideoEntityType } from "../../utils/youtube-injection-surface";
import {
  getYoutubeEntityVideoId,
  type YoutubeInjectionPage,
} from "./youtube-injection-page";
import type { YouTubeInjectionCore } from "./youtube-injection-types";

type CachedYoutubeEntity = YoutubeVideoLikeContentEntity & {
  unsaved?: boolean;
};

export type YoutubeVideoMetadata = {
  videoId: string;
  videoUrl: string;
  videoTitle: string;
  videoChannel: string;
};

export type YoutubeVideoCache = ReturnType<typeof createYoutubeVideoCache>;

/**
 * Finds the current video, keeps its entity in the local cache and saves it.
 * It keeps no state.
 */
export function createYoutubeVideoCache(
  ctx: Pick<
    YouTubeInjectionCore,
    "deps" | "getState" | "setState" | "getInputs"
  > & {
    page: Pick<
      YoutubeInjectionPage,
      | "getCurrentContentEntity"
      | "getSourceUrl"
      | "isTutorialPage"
      | "isYoutubePage"
    >;
    getPlayer: () => VideoPlayer | null;
  },
) {
  const { page } = ctx;
  const getContentEntities = () => ctx.deps.globalLogic.state.contentEntities;

  const getVideoMetadata = (): YoutubeVideoMetadata | undefined => {
    const videoPlayer = ctx.getPlayer();
    if (videoPlayer) {
      const videoUrl = videoPlayer.getVideoUrl();
      if (videoUrl) {
        const videoId = extractYoutubeIdFromUrl(videoUrl);
        if (videoId) {
          return {
            videoId,
            videoUrl,
            videoTitle: videoPlayer.getMetadata().title ?? "",
            videoChannel: videoPlayer.getMetadata().channel ?? "",
          };
        }
      }
    } else if (page.isYoutubePage()) {
      const videoId = extractYoutubeIdFromUrl(page.getSourceUrl());
      if (videoId) {
        return {
          videoId,
          videoUrl: page.getSourceUrl(),
          videoTitle:
            (getContentEntities()[videoId] as YoutubeContentEntity)?.title ??
            "",
          videoChannel: "",
        };
      }
    } else {
      const currentEntity = page.getCurrentContentEntity();
      if (!currentEntity || !isYoutubeVideoEntityType(currentEntity.type)) {
        return;
      }
      const entity = currentEntity as YoutubeVideoLikeContentEntity;
      const videoId = getYoutubeEntityVideoId(entity);
      if (videoId) {
        return {
          videoId,
          videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
          videoTitle: entity.title ?? "",
          videoChannel: entity.description ?? "",
        };
      }
    }
    return undefined;
  };

  const findCachedEntity = (
    videoId: string,
  ): CachedYoutubeEntity | undefined => {
    const currentContentEntity = page.getCurrentContentEntity();
    if (
      currentContentEntity &&
      isYoutubeVideoEntityType(currentContentEntity.type) &&
      (currentContentEntity.external_id === videoId ||
        currentContentEntity.id === videoId ||
        extractYoutubeIdFromUrl(currentContentEntity.url ?? "") === videoId)
    ) {
      return currentContentEntity as CachedYoutubeEntity;
    }

    const directEntity = getContentEntities()[videoId];
    if (isYoutubeVideoEntityType(directEntity?.type)) {
      return directEntity as CachedYoutubeEntity;
    }

    return Object.values(getContentEntities()).find(
      (entity): entity is CachedYoutubeEntity => {
        return (
          isYoutubeVideoEntityType(entity?.type) &&
          (entity.external_id === videoId ||
            extractYoutubeIdFromUrl(entity.url ?? "") === videoId)
        );
      },
    );
  };

  /** Gives the cached entity of a video, and caches a new one if none. */
  const cacheVideoLocally = (videoId: string): CachedYoutubeEntity => {
    const cachedEntity = findCachedEntity(videoId);
    if (cachedEntity) {
      return cachedEntity;
    }

    const videoMetadata = getVideoMetadata();
    const now = Date.now();
    const videoEntity: YoutubeContentEntity & { unsaved: true } = {
      id: mapSharedContentIdDeterministicSync({
        type: "youtube",
        externalId: videoId,
      }),
      type: "youtube",
      external_id: videoId,
      url:
        videoMetadata?.videoUrl ?? "https://www.youtube.com/watch?v=" + videoId,
      title: videoMetadata?.videoTitle ?? "",
      description: videoMetadata?.videoChannel ?? "",
      published_at: now,
      unsaved: true,
      created_at: now,
      updated_at: now,
    };

    ctx.deps.globalLogic.addContentEntitiesToCache([videoEntity]);
    return videoEntity;
  };

  return {
    getVideoMetadata,
    cacheVideoLocally,

    /** Shows the save state of an updated entity when it is the current video. */
    applySaveFeedback: (entity: ContentEntity) => {
      const updatedVideoId = getYoutubeEntityVideoId(entity);
      if (!updatedVideoId) {
        return;
      }

      const currentEntity = page.getCurrentContentEntity();
      const currentVideoId = currentEntity
        ? getYoutubeEntityVideoId(currentEntity)
        : getVideoMetadata()?.videoId;
      if (updatedVideoId !== currentVideoId) {
        return;
      }

      const hasLocalSaveFeedback = entity.unsaved !== true;
      if (ctx.getState().hasLocalSaveFeedback !== hasLocalSaveFeedback) {
        ctx.setState({ hasLocalSaveFeedback });
      }
    },

    saveVideo: () => {
      const { globalLogic } = ctx.deps;
      if (page.isYoutubePage()) {
        const { csLoadState } = globalLogic.state;
        const currentContentEntity = page.getCurrentContentEntity();
        if (
          csLoadState !== "success" ||
          !isYoutubeVideoEntityType(currentContentEntity?.type)
        ) {
          return;
        }
      }

      const videoId = getVideoMetadata()?.videoId;

      if (
        (!page.isYoutubePage() ||
          page.getCurrentContentEntity()?.unsaved === true) &&
        videoId
      ) {
        const videoEntity = cacheVideoLocally(videoId);
        globalLogic.activateViewerContent(videoEntity.id, {
          readyForStorageOps: true,
        });
        void globalLogic.saveCurrentPage();

        ctx.getInputs().events.emitDetached({
          type: "sidebarOpen",
          tab: page.isTutorialPage() ? "search" : "notes",
        });
        return;
      }

      void globalLogic.saveCurrentPage();
    },
  };
}
