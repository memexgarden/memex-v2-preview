import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { ContentEntityPersistenceLogic } from "~/features/page-interactions/logic/content-entity-persistence-logic";
import { InstagramEnrichmentLogic } from "~/features/instagram/logic/instagram-enrichment-logic";
import type { ImageAnalysisLogic } from "~/features/images/logic/image-analysis-logic";
import { InstagramAssetsLogic } from "~/features/instagram/logic/instagram-assets-logic";
import type { InstagramContentDataLogic } from "~/features/instagram/logic/instagram-content-data-logic";
import { LinkedInPostEnrichmentLogic } from "~/features/linkedIn/logic/linkedin-post-enrichment-logic";
import { LinkedInProfileEnrichmentLogic } from "~/features/linkedIn/logic/linkedin-profile-enrichment-logic";
import { TwitterProfileEnrichmentLogic } from "~/features/twitter/logic/twitter-profile-enrichment-logic";
import { SocialLogic } from "~/features/social/logic/social-logic";
import { reportAsyncEnrichmentIssue } from "~/features/core/utils/async-enrichment-error-reporting";
import { createDeferredEnrichContentResult } from "../utils/deferred-enrichment";
import { recordSummaryAiConnectionUnavailable } from "~/features/content-processing/utils/processing-requests";
import {
  enrichVideoMediaSummaries,
  hasMissingVideoMediaSummaries,
} from "~/features/content-enrichment/utils/enrich-video-media-summaries";
import {
  hasUsageBalanceToStartStep,
  resolveBillingUserIdForEntity,
} from "~/features/entitlements/utils/content-billing";
import {
  buildUnavatarUrl,
  hasStoredImageAssetPath,
  uploadRemoteProfileImageAssetFromSources,
} from "~/features/social/utils/profile-assets";
import type { TwitterLogic } from "~/features/twitter/logic/twitter-logic";
import type { BackendLogicDeps } from "../handlers/types";
import type { ContentSummaryWorkflow } from "../handlers/content-enrichment-workflow-types";
import { getInstagramAvatarAssetPath } from "./create-instagram-content-data";
import { PROCESSING_INSUFFICIENT_CREDITS_MESSAGE } from "../../entitlements/types";

type AppDeps = Pick<BackendLogicDeps, "storage" | "services">;

export function createTwitterProfileEnrichmentLogic({
  storage,
  services,
  imageAnalysis,
  twitter,
}: AppDeps & {
  imageAnalysis: Pick<ImageAnalysisLogic, "analyzeRemoteImageForIndexing">;
  twitter: Pick<TwitterLogic, "uploadTwitterProfileImageAsset">;
}): TwitterProfileEnrichmentLogic {
  const social = new SocialLogic({
    service: services.social,
    storage: storage.social,
  });
  const contentEntityPersistence = new ContentEntityPersistenceLogic({
    storage: { pageInteractions: storage.pageInteractions },
  });

  return new TwitterProfileEnrichmentLogic({
    storage: {
      twitter: storage.twitter,
    },
    services: {
      openRouter: services.openRouter,
      backendSentry: services.backendSentry,
      logger: services.logger,
    },
    pageInteractions: contentEntityPersistence,
    analyzeRemoteImageForIndexing: (sourceUrl) =>
      runBoundaryEffect(
        imageAnalysis.analyzeRemoteImageForIndexing({ sourceUrl }),
      ),
    hasStoredImageAssetPath: social.hasStoredImageAssetPath.bind(social),
    buildUnavatarUrl: (handle) =>
      buildUnavatarUrl({ network: "twitter", handle }),
    uploadRemoteAvatar:
      social.uploadRemoteProfileImageAssetFromSources.bind(social),
    uploadTwitterProfileImageAsset:
      twitter.uploadTwitterProfileImageAsset.bind(twitter),
    reportAsyncEnrichmentIssue,
    createDeferredEnrichContentResult,
  });
}

export function createInstagramEnrichmentLogic({
  storage,
  services,
  imageAnalysis,
  instagramContentData,
  contentSummaryWorkflow,
}: AppDeps & {
  imageAnalysis: Pick<ImageAnalysisLogic, "analyzeRemoteImageForIndexing">;
  instagramContentData: Pick<
    InstagramContentDataLogic,
    "getInstagramPostData" | "getInstagramProfileData"
  >;
  contentSummaryWorkflow: ContentSummaryWorkflow;
}): InstagramEnrichmentLogic {
  const appDeps = { services, storage };
  const instagramAssets = new InstagramAssetsLogic({
    services: {
      instagram: services.instagram,
      backendSentry: services.backendSentry,
    },
    storage: { instagram: storage.instagram },
    hasStoredImageAssetPath: (assetPath) =>
      hasStoredImageAssetPath({ deps: appDeps, assetPath }),
  });

  return new InstagramEnrichmentLogic({
    ...appDeps,
    getAvatarAssetPath: getInstagramAvatarAssetPath,
    getInstagramPostData: (params) =>
      instagramContentData.getInstagramPostData(params),
    getInstagramProfileData: (params) =>
      instagramContentData.getInstagramProfileData(params),
    persistInstagramImages: (params) =>
      instagramAssets.persistInstagramImages(params),
    analyzeRemoteImage: (sourceUrl) =>
      runBoundaryEffect(
        imageAnalysis.analyzeRemoteImageForIndexing({ sourceUrl }),
      ),
    hasUsageBalanceToStartStep: (userId, requiredUsageMicros) =>
      hasUsageBalanceToStartStep(storage, userId, requiredUsageMicros),
    insufficientCreditsMessage: PROCESSING_INSUFFICIENT_CREDITS_MESSAGE,
    resolveBillingUserId: ({ userId, rowUserId }) =>
      resolveBillingUserIdForEntity({ deps: { userId }, rowUserId }),
    hasMissingVideoMediaSummaries,
    enrichVideoMediaSummaries: (params) =>
      enrichVideoMediaSummaries({
        ...params,
        contentSummaryWorkflow,
        contentBodies: storage.contentBodies,
      }),
    recordSummaryAiConnectionUnavailable: (params) =>
      recordSummaryAiConnectionUnavailable({ ...params, deps: appDeps }),
  });
}

/** The post and the profile share the operations that store profile images. */
export function createLinkedInEnrichmentLogics({
  storage,
  services,
  imageAnalysis,
}: AppDeps & {
  imageAnalysis: Pick<ImageAnalysisLogic, "analyzeTransformedStorageImage">;
}): {
  post: LinkedInPostEnrichmentLogic;
  profile: LinkedInProfileEnrichmentLogic;
} {
  const appDeps = { services, storage };
  const linkedInProfileImageOperations = {
    hasStoredImageAssetPath: (assetPath: string) =>
      hasStoredImageAssetPath({ deps: appDeps, assetPath }),
    uploadRemoteProfileImageAssetFromSources: (
      params: Omit<
        Parameters<typeof uploadRemoteProfileImageAssetFromSources>[0],
        "deps"
      >,
    ) =>
      uploadRemoteProfileImageAssetFromSources({
        ...params,
        deps: appDeps,
      }),
  };

  return {
    profile: new LinkedInProfileEnrichmentLogic({
      ...appDeps,
      ...linkedInProfileImageOperations,
    }),
    post: new LinkedInPostEnrichmentLogic({
      ...appDeps,
      ...linkedInProfileImageOperations,
      analyzeStoredImage: (path) =>
        runBoundaryEffect(
          imageAnalysis.analyzeTransformedStorageImage({
            path,
            profile: "analysis",
          }),
        ),
    }),
  };
}
