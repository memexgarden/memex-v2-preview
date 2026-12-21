import type { InstagramContentDataLogic } from "../../instagram/logic/instagram-content-data-logic";
import type { RumbleSaveWorkflow } from "../../rumble/types";
import type { TweetSaveData, TwitterWorkflow } from "../../twitter/types";
import type { FunctionHandlerDeps } from "./types";

export type SocialSaveWorkflow = RumbleSaveWorkflow & {
  syncSavedSocialPostTargets: typeof import("../../twitter/utils/save-linked-tweet-articles").syncSavedSocialPostTargets;
  getFacebookPostData: typeof import("../../facebook/handlers/get-facebook-post-data").getFacebookPostData;
  getInstagramPostData: InstagramContentDataLogic["getInstagramPostData"];
  getInstagramProfileData: InstagramContentDataLogic["getInstagramProfileData"];
  getLinkedInCompanySaveData: typeof import("../../linkedIn/handlers/get-linkedin-post-data").getLinkedInCompanySaveData;
  getLinkedInPostSaveData: typeof import("../../linkedIn/handlers/get-linkedin-post-data").getLinkedInPostSaveData;
  getLinkedInProfileSaveData: typeof import("../../linkedIn/handlers/get-linkedin-post-data").getLinkedInProfileSaveData;
  getTweetSaveData: (
    tweetId: string,
    deps: FunctionHandlerDeps,
    provider?: import("@app/common/features/page-interactions/cloud-functions/types").SaveContentProvider,
    prefetchedXPost?: import("@app/common/features/page-interactions/cloud-functions/types").PrefetchedXPost,
  ) => Promise<TweetSaveData>;
  getTwitterProfileData: (
    username: string,
    deps: FunctionHandlerDeps,
    provider?: import("@app/common/features/page-interactions/cloud-functions/types").SaveContentProvider,
    prefetchedXProfile?: import("@app/common/features/page-interactions/cloud-functions/types").PrefetchedXProfile,
  ) => ReturnType<TwitterWorkflow["getTwitterProfileData"]>;
  mergeFacebookEntityForSave: typeof import("../../facebook/handlers/get-facebook-post-data").mergeFacebookEntityForSave;
  resolveFacebookSourceUrl: typeof import("../../facebook/handlers/get-facebook-post-data").resolveFacebookSourceUrl;
};
