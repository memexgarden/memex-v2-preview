import {
    MEMEX_CLIENT_HEADERS,
    memexClientDescriptorSchema,
    type MemexClientDescriptor,
    type MemexCompatibilityErrorEnvelope,
    type MemexCompatibilityResult,
} from '@app/common/features/self-hosting/contracts'
import type { IncomingMessage } from 'node:http'
import type { SelfHostedServerConfig } from './config'
import { readHeader } from './http'

export function readClientDescriptor(
    request: IncomingMessage,
): MemexClientDescriptor | null {
    const clientType = readHeader(request, MEMEX_CLIENT_HEADERS.type)
    const clientVersion = readHeader(request, MEMEX_CLIENT_HEADERS.version)
    const protocolMin = readHeader(request, MEMEX_CLIENT_HEADERS.protocolMin)
    const protocolMax = readHeader(request, MEMEX_CLIENT_HEADERS.protocolMax)
    const instanceId = readHeader(request, MEMEX_CLIENT_HEADERS.instanceId)

    const parsed = memexClientDescriptorSchema.safeParse({
        clientType,
        clientVersion,
        protocolMin: protocolMin ? Number(protocolMin) : undefined,
        protocolMax: protocolMax ? Number(protocolMax) : undefined,
        instanceId,
    })
    return parsed.success ? parsed.data : null
}

export function compatibilityMessage(result: MemexCompatibilityResult): string {
    if (result.componentToUpdate === 'extension') {
        return `Update the Memex extension to ${result.recommendedExtensionVersion} or newer to use this server.`
    }
    if (result.componentToUpdate === 'server') {
        return 'This Memex server is too old for the installed extension. Ask the instance administrator to update it.'
    }
    return 'The Memex extension and server are compatible.'
}

export function createCompatibilityEnvelope(params: {
    result: MemexCompatibilityResult
    config: SelfHostedServerConfig
}): MemexCompatibilityErrorEnvelope {
    return {
        error: 'memex_incompatible_client',
        errorCode: params.result.status,
        message: compatibilityMessage(params.result),
        blocked: params.result.blocked,
        componentToUpdate: params.result.componentToUpdate,
        clientVersion: params.result.clientVersion,
        serverVersion: params.result.serverVersion,
        protocolVersion: params.result.protocolVersion,
        minExtensionVersion: params.result.minExtensionVersion,
        maxExtensionVersion: params.result.maxExtensionVersion,
        recommendedExtensionVersion: params.result.recommendedExtensionVersion,
        compatibilityRecordId: params.config.compatibilityRecordId,
        ...(params.config.updateHelpUrl
            ? { helpUrl: params.config.updateHelpUrl }
            : {}),
    }
}

export function missingClientMetadataResponse(config: SelfHostedServerConfig) {
    return {
        error: 'memex_client_metadata_required',
        errorCode: 'extension_update_required',
        message:
            'This server requires a Memex client that sends compatibility metadata.',
        blocked: true,
        componentToUpdate: 'extension',
        serverVersion: config.discovery.serverVersion,
        protocolVersion: config.discovery.protocolVersion,
        minExtensionVersion: config.discovery.minExtensionVersion,
        maxExtensionVersion: config.discovery.maxExtensionVersion,
        recommendedExtensionVersion:
            config.discovery.recommendedExtensionVersion,
        compatibilityRecordId: config.compatibilityRecordId,
        ...(config.updateHelpUrl ? { helpUrl: config.updateHelpUrl } : {}),
    } as const
}
