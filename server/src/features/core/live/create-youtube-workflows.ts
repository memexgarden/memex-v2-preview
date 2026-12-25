import { FetchYoutubeTranscriptLogic } from "~/features/youtube/logic/fetch-youtube-transcript-logic";
import { YoutubeTranscriptSummaryLogic } from "~/features/youtube/logic/youtube-transcript-summary-logic";
import { YoutubeChannelLogic } from "~/features/youtube/logic/youtube-channel-logic";
import { createYoutubeTranscriptDataLogic } from "./create-youtube-transcript-data";
import {
  hasStoredImageAssetPath,
  uploadRemoteProfileImageAssetFromSources,
} from "~/features/social/utils/profile-assets";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { splitFunctionDeps } from "./workflows-helpers";
import type {
  FunctionHandlerDeps,
  YoutubeSaveEnrichmentWorkflow,
  YoutubeTranscriptWorkflow,
} from "../handlers/types";

export function createYoutubeChannelLogic(
  deps: Pick<FunctionHandlerDeps, "services" | "storage">,
): YoutubeChannelLogic {
  return new YoutubeChannelLogic({
    services: deps.services,
    storage: deps.storage,
    hasStoredImageAssetPath,
    uploadRemoteProfileImageAssetFromSources,
  });
}

export function createYoutubeSaveEnrichmentWorkflow(): YoutubeSaveEnrichmentWorkflow {
  return {
    getYoutubeChannelData: (channelId, deps) =>
      createYoutubeChannelLogic(deps).getChannelData(channelId),
    getYoutubeMetadataAndTranscriptForSave: ({ deps, ...input }) =>
      createYoutubeTranscriptDataLogic(
        deps,
      ).getYoutubeMetadataAndTranscriptForSave({
        ...input,
        userId: deps.userId,
      }),
  };
}

export function createYoutubeTranscriptWorkflow(): YoutubeTranscriptWorkflow {
  return {
    hydrateStoredTranscript: (entity, deps) =>
      createYoutubeTranscriptDataLogic(deps).hydrateStoredYoutubeTranscript(
        entity,
      ),
    hydrateStoredTranscriptEffect: (entity, deps) =>
      createYoutubeTranscriptDataLogic(
        deps,
      ).hydrateStoredYoutubeTranscriptEffect(entity),
    getMetadata: (deps, ...params) =>
      createYoutubeTranscriptDataLogic(deps).getYoutubeMetadataData(
        deps.userId,
        ...params,
      ),
    getCaptions: (input, deps) =>
      createYoutubeTranscriptDataLogic(deps).getYoutubeTranscriptDataOnly({
        ...input,
        userId: deps.userId,
      }),
    transcribeAudio: (input, deps) =>
      createYoutubeTranscriptDataLogic(deps).transcribeYoutubeAudio(input),
    fetchTranscript: (payload, deps) => {
      const { appDeps, requestContext } = splitFunctionDeps(deps);
      return new FetchYoutubeTranscriptLogic({
        app: appDeps,
        getEdgeRuntimeWaitUntil: () => deps.services.edgeRuntime.getWaitUntil(),
      }).execute(payload, requestContext);
    },
    summarizeTranscript: (
      { signal, ...input },
      { services, contentSummaryWorkflow },
    ) =>
      runBoundaryEffect(
        new YoutubeTranscriptSummaryLogic({
          services,
          contentSummaryWorkflow,
        }).summarizeTranscript(input),
        { signal },
      ),
  };
}
