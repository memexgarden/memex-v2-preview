import type { ImageAnalysisLogic } from "~/features/images/logic/image-analysis-logic";
import type { InstagramContentDataLogic } from "~/features/instagram/logic/instagram-content-data-logic";
import { enrichTweet } from "~/features/twitter/handlers/enrich-tweet";
import { enrichRedditContent } from "~/features/reddit/handlers/enrich-reddit-content";
import { enrichSubredditContent } from "~/features/reddit/handlers/enrich-subreddit-content";
import { EnrichYoutubeContentLogic } from "~/features/youtube/logic/enrich-youtube-content-logic";
import { recordSummaryAiConnectionUnavailable } from "~/features/content-processing/utils/processing-requests";
import { uploadRemoteImageWithRailwayFallback } from "~/features/content-enrichment/utils/remote-image-storage";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { runEnrichment } from "~/features/core/utils/deferred-enrichment";
import { splitFunctionDeps } from "./workflows-helpers";
import type { TwitterLogic } from "~/features/twitter/logic/twitter-logic";
import type {
  BackendLogicDeps,
  ContentEnrichmentWorkflow,
} from "../handlers/types";
import type { ContentSummaryWorkflow } from "../handlers/content-enrichment-workflow-types";
import {
  createInstagramEnrichmentLogic,
  createLinkedInEnrichmentLogics,
  createTwitterProfileEnrichmentLogic,
} from "./create-social-enrichers";
import { createYoutubeChannelLogic } from "./create-youtube-workflows";
import {
  RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
  RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
} from "../../content-enrichment/types";

export function createContentEnrichmentWorkflow({
  storage,
  services,
  imageAnalysis,
  twitter,
  instagramContentData,
  contentSummaryWorkflow,
}: Pick<BackendLogicDeps, "storage" | "services"> & {
  imageAnalysis: Pick<
    ImageAnalysisLogic,
    "analyzeRemoteImageForIndexing" | "analyzeTransformedStorageImage"
  >;
  twitter: Pick<TwitterLogic, "uploadTwitterProfileImageAsset">;
  instagramContentData: Pick<
    InstagramContentDataLogic,
    "getInstagramPostData" | "getInstagramProfileData"
  >;
  contentSummaryWorkflow: ContentSummaryWorkflow;
}): ContentEnrichmentWorkflow {
  const twitterProfileEnrichment = createTwitterProfileEnrichmentLogic({
    storage,
    services,
    imageAnalysis,
    twitter,
  });
  const linkedInEnrichment = createLinkedInEnrichmentLogics({
    storage,
    services,
    imageAnalysis,
  });
  const instagramEnrichment = createInstagramEnrichmentLogic({
    storage,
    services,
    imageAnalysis,
    instagramContentData,
    contentSummaryWorkflow,
  });

  return {
    enrichAnnotationContent: async (payload, deps, options) => {
      const module =
        await import("~/features/annotations/handlers/enrich-annotation-content.js");
      return module.enrichAnnotationContent(payload, deps, options);
    },
    enrichTiktokContent: async (payload, deps, options) => {
      const module =
        await import("~/features/tiktok/handlers/enrich-tiktok-content.js");
      return module.enrichTiktokContent(payload, deps, options);
    },
    enrichRumbleContent: async (payload, deps, options) => {
      const module =
        await import("~/features/rumble/handlers/enrich-rumble-content.js");
      return module.enrichRumbleContent(payload, deps, options);
    },
    enrichRumbleChannelContent: async (payload, deps, options) => {
      const module =
        await import("~/features/rumble/handlers/enrich-rumble-content.js");
      return module.enrichRumbleChannelContent(payload, deps, options);
    },
    enrichFacebookContent: async (payload, deps, collaborators, options) => {
      const module =
        await import("~/features/facebook/handlers/enrich-facebook-content.js");
      return module.enrichFacebookContent(
        payload,
        deps,
        collaborators,
        options,
      );
    },
    enrichImageContent: async (payload, deps, options) => {
      const module =
        await import("~/features/images/handlers/enrich-image-content.js");
      return module.enrichImageContent(payload, deps, options);
    },
    enrichBookContent: async (payload, deps, options) => {
      const module =
        await import("~/features/books/handlers/enrich-book-content.js");
      return module.enrichBookContent(payload, deps, options);
    },
    enrichYoutubeContent: (payload, deps, options) => {
      const { appDeps, requestContext } = splitFunctionDeps(deps);
      return new EnrichYoutubeContentLogic({
        ...appDeps,
        ports: {
          recordSummaryAiConnectionUnavailable,
        },
      }).execute(payload, requestContext, options);
    },
    enrichYoutubeChannelContent: (payload, deps, options) =>
      runBoundaryEffect(
        createYoutubeChannelLogic(deps).enrich(payload),
        options,
      ),
    enrichTwitterContent: enrichTweet,
    enrichTwitterProfileContent: (payload, userId, options) =>
      runEnrichment(twitterProfileEnrichment.enrich(payload, userId), {
        waitForEnrichment: payload.waitForEnrichment,
        ...options,
      }),
    enrichLinkedInContent: (payload, deps, options) =>
      runEnrichment(
        linkedInEnrichment.post.enrichLinkedInContent(payload, {
          userId: deps.userId,
          saveContent: (input) =>
            deps.sharingRuntimeWorkflow.saveContentEntity(input, deps),
          uploadRemoteImage: (params) =>
            uploadRemoteImageWithRailwayFallback({
              ...params,
              deps,
              quality: RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
              maxDimension: RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
            }),
          transcribeMedia: (params) =>
            deps.mediaEnrichmentWorkflow.transcribeMediaUrlCandidatesWithBilling(
              {
                ...params,
                deps,
                transcriptionWorkflow: deps.mediaEnrichmentWorkflow,
              },
            ),
        }),
        { waitForEnrichment: payload.waitForEnrichment, ...options },
      ),
    enrichLinkedInProfileContent: (payload, deps, options) =>
      runBoundaryEffect(
        linkedInEnrichment.profile.enrichLinkedInProfileContent(
          payload,
          deps.userId,
        ),
        options,
      ),
    enrichInstagramContent: (payload, deps, options) =>
      runEnrichment(
        instagramEnrichment.enrichInstagramContent(payload, {
          userId: deps.userId,
          saveContent: (input) =>
            deps.sharingRuntimeWorkflow.saveContentEntity(input, deps),
        }),
        { waitForEnrichment: payload.waitForEnrichment, ...options },
      ),
    enrichRedditContent,
    enrichSubredditContent,
  };
}
