import {
    createBackendWorkflows,
    type XSyncConfig,
} from '../../functions/workflows'

export const testXSyncConfig: XSyncConfig = {
    api: {
        oauthClientId: '',
        oauthClientSecret: '',
        consumerSecret: '',
        bearerToken: '',
    },
    webhookId: '',
    webhookEndpoint: {
        publicOrigin: '',
        apiUrl: '',
        publicFunctionsUrl: '',
    },
    isSelfHosted: false,
}

export function createTestBackendWorkflows(
    deps: Parameters<typeof createBackendWorkflows>[0],
) {
    return createBackendWorkflows({
        ...deps,
        selfHosted: deps.selfHosted ?? false,
        stripePriceIds: deps.stripePriceIds ?? {},
        pdfSourceStorageBucket: 'pdf-assets',
        xSyncConfig: testXSyncConfig,
    })
}
