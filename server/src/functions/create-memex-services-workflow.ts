import type { ContentApiWorkflow } from '~/features/content-api/types'
import { MemexServicesLogic } from '~/features/memex-services/logic/memex-services-logic'
import { requestOpenRouterEmbeddings } from '~/features/open-router/services/embedding-request'
import { forwardOpenRouterRequest } from '~/features/open-router/services/forward-request'
import { getEnv } from '~/utils/env'
import type { BackendLogicDeps, ContentBillingWorkflow } from './types'

export function createMemexServicesWorkflow({
    storage,
    contentBillingWorkflow,
    getContentApiWorkflow,
    selfHosted,
}: {
    storage: Pick<BackendLogicDeps['storage'], 'memexServices'>
    contentBillingWorkflow: Pick<
        ContentBillingWorkflow,
        'chargeUsageBalance' | 'getTotalRemainingUsageBalanceMicros'
    >
    getContentApiWorkflow: () => Pick<ContentApiWorkflow, 'fetchSocialContent'>
    selfHosted: boolean
}): MemexServicesLogic {
    const apiKey = getEnv('OPENROUTER_API_KEY') || getEnv('OPEN_ROUTER_API_KEY')
    return new MemexServicesLogic({
        selfHosted,
        storage: { memexServices: storage.memexServices },
        contentBillingWorkflow,
        requestEmbeddings: (input) =>
            requestOpenRouterEmbeddings({
                apiKey,
                input,
            }),
        requestOpenRouter: (path, body) =>
            forwardOpenRouterRequest({
                apiKey,
                path,
                body,
            }),
        fetchContent: (userId, url) =>
            getContentApiWorkflow().fetchSocialContent.executeEffect({
                userId,
                url,
            }),
    })
}
