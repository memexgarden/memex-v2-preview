import type { YoutubeVideoLikeContentEntity } from "@app/common/features/page-interactions/types";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import type { ViewerBackend } from "../types";
import { YoutubeDocumentRenderer } from "../ui/youtube-renderer";
import {
  resolveYoutubeViewerDocument,
  type YoutubeViewerDocument,
} from "./youtube-resolve";

export const youtubeViewerBackend: ViewerBackend<
  YoutubeVideoLikeContentEntity,
  YoutubeViewerDocument
> = {
  key: "youtube",
  supportedContentTypes: ["youtube", "youtubeShorts"],
  capabilities: {
    textHighlights: true,
    areaHighlights: false,
  },
  matches: ({ contentType, contentEntity, detectedContentType, url }) =>
    contentType === "youtube" ||
    contentType === "youtubeShorts" ||
    contentEntity?.type === "youtube" ||
    contentEntity?.type === "youtubeShorts" ||
    detectedContentType === "youtube" ||
    detectedContentType === "youtubeShorts" ||
    extractYoutubeIdFromUrl(url ?? "") != null,
  resolveDocument: resolveYoutubeViewerDocument,
  DocumentRenderer: YoutubeDocumentRenderer,
};
