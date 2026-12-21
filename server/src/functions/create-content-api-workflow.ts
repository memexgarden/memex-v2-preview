import { Effect } from 'effect'
import { ProviderCredentialCryptoService } from '@app/common/features/provider-credentials/services/provider-credential-crypto-service'
import { runBoundaryEffect } from '~/features/core/handlers/handler-effect'
import {
    createMemexServicesClient,
    resolveMemexServicesOrigin,
} from '~/features/memex-services/services/create-memex-services-client'
import { FetchSocialContentLogic } from '~/features/content-api/logic/fetch-social-content-logic'
import { GetContentLogic } from '~/features/content-api/logic/get-content-logic'
import { ReplayMemexGardenContentLogic } from '~/features/content-api/logic/replay-memex-garden-content-logic'
import type { ContentApiWorkflow } from '~/features/content-api/types'
import { MemexPricesLogic } from '~/features/memex-services/logic/memex-prices-logic'
import { MemexServicesCredentialLogic } from '~/features/memex-services/logic/memex-services-credential-logic'
import { MemexPricesService } from '~/features/memex-services/services/memex-prices-service'
import { resolveSocialContentProviderConfig } from '~/features/social-content/services/provider-config'
import { recordProviderResponses } from '~/features/social-content/services/provider-response-tape'
import { getEnv } from '~/utils/env'
import { createYoutubeTranscriptDataLogic } from './create-youtube-transcript-data-logic'
import type { BackendLogicDeps, FunctionHandlerDeps } from './types'
import { createTwitterLogic } from './x-workflows'

type ContentApiWorkflowRefs = Pick<
    FunctionHandlerDeps,
    | 'contentBillingWorkflow'
    | 'mediaEnrichmentWorkflow'
    | 'mediaTranscriptionTimingLogs'
    | 'socialSaveWorkflow'
    | 'tiktokSaveWorkflow'
>

export function createContentApiWorkflow(
    deps: BackendLogicDeps,
    selfHosted: boolean,
    getWorkflows: () => ContentApiWorkflowRefs,
): ContentApiWorkflow {
    const provider = resolveSocialContentProviderConfig((key) => getEnv(key))
    const memexServicesOrigin = resolveMemexServicesOrigin(
        getEnv('MEMEX_SERVICES_URL'),
    )
    const twitter = createTwitterLogic({
        storage: deps.storage,
        services: deps.services,
    })
    const getYoutubeLogic = () => {
        const workflows = getWorkflows()
        return createYoutubeTranscriptDataLogic({
            db: deps.db,
            services: deps.services,
            storage: deps.storage,
            contentBillingWorkflow: workflows.contentBillingWorkflow,
            mediaEnrichmentWorkflow: workflows.mediaEnrichmentWorkflow,
            mediaTranscriptionTimingLogs:
                workflows.mediaTranscriptionTimingLogs,
        })
    }

    const fetchSocialContent = new FetchSocialContentLogic({
        storage: deps.storage.contentFetches,
        selfHosted,
        billing: {
            assertCanStartSaveStep: (userId, requiredUsageMicros) =>
                getWorkflows().contentBillingWorkflow.assertCanStartSaveStep(
                    userId,
                    requiredUsageMicros,
                ),
            chargeUsageBalance: (params) =>
                getWorkflows().contentBillingWorkflow.chargeUsageBalance(
                    params,
                ),
        },
        recordProviderResponses: (work) =>
            Effect.tryPromise({
                try: (signal) =>
                    recordProviderResponses(provider.mode, () =>
                        runBoundaryEffect(work, { signal }),
                    ),
                catch: (error) => error,
            }),
        providers: {
            getTweetSaveData: ({ tweetId, userId }) =>
                twitter.getTweetSaveData({ tweetId, userId }),
            getTwitterProfileData: ({ username, userId }) =>
                twitter.getTwitterProfileData({ username, userId }),
            getYoutubeMetadata: ({ userId, youtubeId }) =>
                getYoutubeLogic().getYoutubeMetadataData(
                    userId,
                    youtubeId,
                    {},
                    { persistAssets: false },
                ),
            getYoutubeCaptions: ({ userId, youtubeId }) =>
                getYoutubeLogic().getYoutubeTranscriptDataOnly({
                    youtubeId,
                    userId,
                }),
            getTiktokVideoCoreData: (externalId) =>
                getWorkflows().tiktokSaveWorkflow.getTiktokVideoCoreData(
                    externalId,
                    { existingEntity: {} },
                ),
            getInstagramPostData: (params) =>
                getWorkflows().socialSaveWorkflow.getInstagramPostData(params),
            getInstagramProfileData: (params) =>
                getWorkflows().socialSaveWorkflow.getInstagramProfileData(
                    params,
                ),
            getFacebookPostData: (params) =>
                getWorkflows().socialSaveWorkflow.getFacebookPostData({
                    ...params,
                    deps: {
                        services: { facebook: deps.services.facebook },
                    },
                }),
            getLinkedInPostSaveData: (url) =>
                getWorkflows().socialSaveWorkflow.getLinkedInPostSaveData(
                    url,
                    deps.services.linkedIn,
                ),
            getLinkedInProfileSaveData: (url) =>
                getWorkflows().socialSaveWorkflow.getLinkedInProfileSaveData(
                    url,
                    deps.services.linkedIn,
                ),
            getLinkedInCompanySaveData: (url) =>
                getWorkflows().socialSaveWorkflow.getLinkedInCompanySaveData(
                    url,
                    deps.services.linkedIn,
                ),
            fetchRedditPostByUrl: (url) =>
                deps.services.reddit.fetchPostByUrl(url),
            fetchRedditSubredditByName: (subredditName) =>
                deps.services.reddit.fetchSubredditByName(subredditName),
            getRumbleVideoSaveData: (url) =>
                getWorkflows().socialSaveWorkflow.getRumbleVideoSaveData({
                    incoming: { url },
                }),
            fetchRumbleChannel: (channelUrl) =>
                deps.services.rumble.fetchChannel(channelUrl),
        },
    })

    const memexServicesCredentials = new MemexServicesCredentialLogic({
        storage: deps.storage.memexServices,
        services: {
            crypto: new ProviderCredentialCryptoService({
                encryptionKey: getEnv('OPENROUTER_KEY_ENCRYPTION_KEY'),
                encryptionKeyName: 'OPENROUTER_KEY_ENCRYPTION_KEY',
            }),
        },
    })
    const memexGardenContent = new ReplayMemexGardenContentLogic({
        source: provider.source,
        readCredential: () =>
            runBoundaryEffect(memexServicesCredentials.readCredential()),
        requestContent: (credential, url, signal) =>
            runBoundaryEffect(
                createMemexServicesClient(
                    credential,
                    memexServicesOrigin,
                ).requestContent(url, signal),
                { signal },
            ),
    })

    const getContent = new GetContentLogic({
        storage: { pageInteractions: deps.storage.pageInteractions },
        fetchSocialContent: (params) => fetchSocialContent.execute(params),
        withMemexGardenContent: ({ urls, signal, run }) =>
            memexGardenContent.run({
                urls,
                signal,
                run: () => runBoundaryEffect(run(), { signal }),
            }),
    })

    return {
        fetchSocialContent: {
            executeEffect: (params) => fetchSocialContent.execute(params),
        },
        getContent,
        memexGardenContent,
        prices: new MemexPricesLogic({
            memexGarden: selfHosted
                ? new MemexPricesService(memexServicesOrigin)
                : null,
            now: Date.now,
        }),
    }
}
