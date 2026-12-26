import {
  getFacebookPostData,
  mergeFacebookEntityForSave,
  resolveFacebookSourceUrl,
} from "~/features/facebook/handlers/get-facebook-post-data";
import {
  getLinkedInCompanySaveData,
  getLinkedInPostSaveData,
  getLinkedInProfileSaveData,
} from "~/features/linkedIn/handlers/get-linkedin-post-data";
import { syncSavedSocialPostTargets } from "~/features/twitter/utils/save-linked-tweet-articles";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { RumbleSaveLogic } from "~/features/rumble/logic/rumble-save-logic";
import type { InstagramContentDataLogic } from "~/features/instagram/logic/instagram-content-data-logic";
import type { TwitterLogic } from "~/features/twitter/logic/twitter-logic";
import type { BackendLogicProps, SocialSaveWorkflow } from "../handlers/types";

export function createSocialSaveWorkflow({
  services,
  instagramContentData,
  twitter,
}: Pick<BackendLogicProps<never, "rumble">, "services"> & {
  instagramContentData: Pick<
    InstagramContentDataLogic,
    "getInstagramPostData" | "getInstagramProfileData"
  >;
  twitter: Pick<TwitterLogic, "getTweetSaveData" | "getTwitterProfileData">;
}): SocialSaveWorkflow {
  const rumbleSave = new RumbleSaveLogic({
    storage: {},
    services: { rumble: services.rumble },
  });

  return {
    syncSavedSocialPostTargets: (params) =>
      runBoundaryEffect(syncSavedSocialPostTargets(params)),
    getFacebookPostData,
    getInstagramPostData: (params) =>
      instagramContentData.getInstagramPostData(params),
    getInstagramProfileData: (params) =>
      instagramContentData.getInstagramProfileData(params),
    getLinkedInCompanySaveData,
    getLinkedInPostSaveData,
    getLinkedInProfileSaveData,
    getRumbleVideoSaveData: rumbleSave.getRumbleVideoSaveData.bind(rumbleSave),
    getRumbleChannelSaveData:
      rumbleSave.getRumbleChannelSaveData.bind(rumbleSave),
    getTweetSaveData: (tweetId, deps, provider, prefetchedXPost) =>
      twitter.getTweetSaveData({
        tweetId,
        userId: deps.userId,
        provider,
        prefetchedXPost,
      }),
    getTwitterProfileData: (username, deps, provider, prefetchedXProfile) =>
      twitter.getTwitterProfileData({
        username,
        userId: deps.userId,
        provider,
        prefetchedXProfile,
      }),
    mergeFacebookEntityForSave,
    resolveFacebookSourceUrl,
  };
}
