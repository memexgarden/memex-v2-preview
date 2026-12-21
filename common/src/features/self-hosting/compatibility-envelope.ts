import { isResponseObject } from '../../utils/response-object'
import type {
    MemexCompatibilityErrorEnvelope,
    MemexCompatibilityStatus,
} from './contracts'
import { getMemexVersionFormatIssue } from './version-format'

export const MEMEX_COMPATIBILITY_STATUSES = [
    'compatible',
    'extension_update_recommended',
    'extension_update_required',
    'server_update_recommended',
    'server_update_required',
    'server_maintenance',
    'unknown_protocol',
] as const

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export function isSecureOrLocalUrl(value: string, realtime = false): boolean {
    try {
        const url = new URL(value)
        const secureProtocol = realtime ? 'wss:' : 'https:'
        const localProtocol = realtime ? 'ws:' : 'http:'
        return (
            url.protocol === secureProtocol ||
            (url.protocol === localProtocol && LOCAL_HOSTS.has(url.hostname))
        )
    } catch {
        return false
    }
}

function isVersion(value: unknown): value is string {
    return (
        typeof value === 'string' && getMemexVersionFormatIssue(value) === null
    )
}

function isStatus(value: unknown): value is MemexCompatibilityStatus {
    return MEMEX_COMPATIBILITY_STATUSES.some((status) => status === value)
}

export function parseCompatibilityErrorEnvelope(
    payload: unknown,
): MemexCompatibilityErrorEnvelope | undefined {
    if (!isResponseObject(payload)) return undefined
    const {
        error,
        errorCode,
        message,
        blocked,
        componentToUpdate,
        clientVersion,
        serverVersion,
        protocolVersion,
        minExtensionVersion,
        maxExtensionVersion,
        recommendedExtensionVersion,
        compatibilityRecordId,
        helpUrl,
    } = payload
    if (
        error !== 'memex_incompatible_client' ||
        !isStatus(errorCode) ||
        typeof message !== 'string' ||
        message.length === 0 ||
        typeof blocked !== 'boolean' ||
        (componentToUpdate !== null &&
            componentToUpdate !== 'server' &&
            componentToUpdate !== 'extension') ||
        !isVersion(clientVersion) ||
        !isVersion(serverVersion) ||
        !isVersion(minExtensionVersion) ||
        (maxExtensionVersion !== null && !isVersion(maxExtensionVersion)) ||
        !isVersion(recommendedExtensionVersion) ||
        typeof protocolVersion !== 'number' ||
        !Number.isInteger(protocolVersion) ||
        protocolVersion <= 0 ||
        typeof compatibilityRecordId !== 'string' ||
        compatibilityRecordId.length === 0 ||
        (helpUrl !== undefined &&
            (typeof helpUrl !== 'string' || !isSecureOrLocalUrl(helpUrl)))
    )
        return undefined

    return {
        error,
        errorCode,
        message,
        blocked,
        componentToUpdate,
        clientVersion,
        serverVersion,
        protocolVersion,
        minExtensionVersion,
        maxExtensionVersion,
        recommendedExtensionVersion,
        compatibilityRecordId,
        ...('helpUrl' in payload && { helpUrl }),
    }
}
