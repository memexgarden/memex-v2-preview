import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { findCurrentTweetVideoElement } from "@/features/social-media/utils/current-tweet-video";
import {
  extractVideoMetadata,
  getVideoTranscriptionLookupKeys,
} from "@/features/media-transcription/utils/video-metadata";
import { ContentPageSiteToolsLogic } from "@/features/webmcp/logic/content-page-site-tools-logic";
import type { WebMcpToolRegistrationServiceInterface } from "@/features/webmcp/services/types";
import type { ContentScriptServices } from "@/features/core/live/services/content-script/types";
import { highlightPassages } from "./content-script-highlight-passages";

/** The caller mounts the tools when the page is ready, and unmounts them. */
export function createSiteTools({
  bgModules,
  globalLogic,
  services,
}: {
  bgModules: BackgroundModuleRemoteInterfaces;
  globalLogic: Pick<
    ContentScriptGlobalUILogic,
    | "addContentEntitiesToCache"
    | "plugins"
    | "saveUnsavedContentEntity"
    | "state"
  >;
  services: ContentScriptServices & {
    webMcpToolRegistration: WebMcpToolRegistrationServiceInterface;
  };
}): ContentPageSiteToolsLogic {
  return new ContentPageSiteToolsLogic({
    document,
    registration: services.webMcpToolRegistration,
    window,
    services,
    bgModules,
    getUserId: () => globalLogic.state.user?.id,
    videoMetadata: {
      extractVideoMetadata,
      findCurrentTweetVideoElement,
      getVideoTranscriptionLookupKeys,
    },
    highlightPassages: (params) =>
      highlightPassages({
        ...params,
        addHighlight: (range) =>
          globalLogic.plugins.highlightAnchoring.addHighlight(
            range,
            true,
            params.color,
          ),
        globalLogic,
      }),
  });
}
