import type { InstagramContentDataLogic } from '../features/instagram/logic/instagram-content-data-logic'
import type { RumbleSaveWorkflow } from '../features/rumble/types'
import type { TweetSaveData, TwitterWorkflow } from '../features/twitter/types'
import type { FunctionHandlerDeps } from './types'

export type SocialSaveWorkflow = RumbleSaveWorkflow & {
    syncSavedSocialPostTargets: typeof import('../features/twitter/logic/save-linked-tweet-articles').syncSavedSocialPostTargets
    getFacebookPostData: typeof import('../features/facebook/functions/get-facebook-post-data').getFacebookPostData
    getInstagramPostData: InstagramContentDataLogic['getInstagramPostData']
    getInstagramProfileData: InstagramContentDataLogic['getInstagramProfileData']
    getLinkedInCompanySaveData: typeof import('../features/linkedIn/functions/get-linkedin-post-data').getLinkedInCompanySaveData
    getLinkedInPostSaveData: typeof import('../features/linkedIn/functions/get-linkedin-post-data').getLinkedInPostSaveData
    getLinkedInProfileSaveData: typeof import('../features/linkedIn/functions/get-linkedin-post-data').getLinkedInProfileSaveData
    getTweetSaveData: (
        tweetId: string,
        deps: FunctionHandlerDeps,
        provider?: import('@app/common/features/page-interactions/cloud-functions/types').SaveContentProvider,
        prefetchedXPost?: import('@app/common/features/page-interactions/cloud-functions/types').PrefetchedXPost,
    ) => Promise<TweetSaveData>
    getTwitterProfileData: (
        username: string,
        deps: FunctionHandlerDeps,
        provider?: import('@app/common/features/page-interactions/cloud-functions/types').SaveContentProvider,
        prefetchedXProfile?: import('@app/common/features/page-interactions/cloud-functions/types').PrefetchedXProfile,
    ) => ReturnType<TwitterWorkflow['getTwitterProfileData']>
    mergeFacebookEntityForSave: typeof import('../features/facebook/functions/get-facebook-post-data').mergeFacebookEntityForSave
    resolveFacebookSourceUrl: typeof import('../features/facebook/functions/get-facebook-post-data').resolveFacebookSourceUrl
}
