import {
    MEMEX_DISCOVERY_SCHEMA_VERSION,
    MEMEX_PROTOCOL_VERSION,
    memexInstanceDiscoverySchema,
    type MemexInstanceDiscovery,
} from './contracts'
import {
    appendMemexEndpointPath,
    MEMEX_ADMIN_SETTINGS_PATH,
    resolveMemexPublicEndpoints,
} from './endpoints'

export type MemexInstanceDiscoveryInput = {
    instanceId: string
    displayName: string
    serverVersion: string
    protocolVersion?: number
    minExtensionVersion: string
    maxExtensionVersion: string | null
    recommendedExtensionVersion: string
    publicOrigin: string
    publishableKey: string
    adminPath?: string
    serverUpdatePath?: string
    extensionIds: string[]
    capabilities: MemexInstanceDiscovery['capabilities']
}

export function buildMemexInstanceDiscovery(
    input: MemexInstanceDiscoveryInput,
): MemexInstanceDiscovery {
    const endpoints = resolveMemexPublicEndpoints(input.publicOrigin)
    const publicOrigin = endpoints.publicOrigin
    const realtimeUrl = new URL(endpoints.realtimeUrl)
    realtimeUrl.protocol = realtimeUrl.protocol === 'https:' ? 'wss:' : 'ws:'

    return memexInstanceDiscoverySchema.parse({
        schemaVersion: MEMEX_DISCOVERY_SCHEMA_VERSION,
        instanceId: input.instanceId,
        displayName: input.displayName,
        serverVersion: input.serverVersion,
        protocolVersion: input.protocolVersion ?? MEMEX_PROTOCOL_VERSION,
        minExtensionVersion: input.minExtensionVersion,
        maxExtensionVersion: input.maxExtensionVersion,
        recommendedExtensionVersion: input.recommendedExtensionVersion,
        compatibilityUrl: appendMemexEndpointPath(
            endpoints.apiUrl,
            'compatibility',
        ),
        publicOrigin,
        appUrl: endpoints.dashboardUrl,
        apiUrl: endpoints.apiUrl,
        functionsUrl: endpoints.functionsUrl,
        providerRuntimeUrl: endpoints.providerRuntimeUrl,
        transcriptionUrl: endpoints.transcriptionUrl,
        publishableKey: input.publishableKey,
        authUrl: endpoints.authUrl,
        extensionPairingUrl: appendMemexEndpointPath(
            endpoints.authUrl,
            'extension-pairing',
        ),
        adminUrl: appendMemexEndpointPath(
            publicOrigin,
            input.adminPath ?? MEMEX_ADMIN_SETTINGS_PATH,
        ),
        serverUpdateUrl: appendMemexEndpointPath(
            publicOrigin,
            input.serverUpdatePath ?? MEMEX_ADMIN_SETTINGS_PATH,
        ),
        authApiUrl: endpoints.authApiUrl,
        storageUrl: endpoints.storageUrl,
        realtimeUrl: realtimeUrl.toString().replace(/\/$/, ''),
        imagesUrl: endpoints.mediaUrl,
        mediaUrl: endpoints.mediaUrl,
        permissionOrigins: [`${publicOrigin}/*`],
        extensionIds: input.extensionIds,
        capabilities: input.capabilities,
    })
}
