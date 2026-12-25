import type { Effect } from "effect";
import type { RumbleSaveWorkflow } from "../../rumble/types";
import type {
  TweetSaveData,
  TwitterWorkflow,
  LinkedPostOperations,
} from "../../twitter/types";
import type { FunctionHandlerDeps } from "./types";
import type { InstagramContentDataLogicInterface } from "../../instagram/types";
import type { FacebookPostOperations } from "../../facebook/types";
import type { LinkedInSaveDataOperations } from "../../linkedIn/types";
import type {
  SaveContentProvider,
  PrefetchedXPost,
  PrefetchedXProfile,
} from "@app/common/features/page-interactions/handlers/types";

export type SocialSaveWorkflow = RumbleSaveWorkflow & {
  syncSavedSocialPostTargets: LinkedPostOperations["syncSavedSocialPostTargets"];
  getFacebookPostData: FacebookPostOperations["getFacebookPostData"];
  getInstagramPostData: InstagramContentDataLogicInterface["getInstagramPostData"];
  getInstagramProfileData: InstagramContentDataLogicInterface["getInstagramProfileData"];
  getLinkedInCompanySaveData: LinkedInSaveDataOperations["getLinkedInCompanySaveData"];
  getLinkedInPostSaveData: LinkedInSaveDataOperations["getLinkedInPostSaveData"];
  getLinkedInProfileSaveData: LinkedInSaveDataOperations["getLinkedInProfileSaveData"];
  getTweetSaveData: (
    tweetId: string,
    deps: FunctionHandlerDeps,
    provider?: SaveContentProvider,
    prefetchedXPost?: PrefetchedXPost,
  ) => Effect.Effect<TweetSaveData, unknown>;
  getTwitterProfileData: (
    username: string,
    deps: FunctionHandlerDeps,
    provider?: SaveContentProvider,
    prefetchedXProfile?: PrefetchedXProfile,
  ) => ReturnType<TwitterWorkflow["getTwitterProfileData"]>;
  mergeFacebookEntityForSave: FacebookPostOperations["mergeFacebookEntityForSave"];
  resolveFacebookSourceUrl: FacebookPostOperations["resolveFacebookSourceUrl"];
};
