import {
    MEMEX_COMPATIBILITY_STATUSES,
    isSecureOrLocalUrl,
} from './compatibility-envelope'
import { z } from 'zod'
import {
    compareMemexVersions,
    memexVersionSchema,
    type MemexVersion,
} from './version'
import { memexSocialProviderCapabilitiesSchema } from './providers'
import { MEMEX_CLIENT_TYPES } from './client-request-headers'

export {
    MEMEX_CLIENT_HEADERS,
    MEMEX_PROTOCOL_VERSION,
    createMemexClientRequestHeaders,
} from './client-request-headers'

export const MEMEX_DISCOVERY_SCHEMA_VERSION = 2

const publicUrlSchema = z
    .string()
    .url()
    .refine((value) => isSecureOrLocalUrl(value), {
        message: 'URL must use HTTPS, except for a local development host',
    })

const realtimeUrlSchema = z
    .string()
    .url()
    .refine((value) => isSecureOrLocalUrl(value, true), {
        message:
            'Realtime URL must use WSS, except for a local development host',
    })

const permissionOriginSchema = z.string().superRefine((value, context) => {
    if (
        !value.endsWith('/*') ||
        value.includes('*://') ||
        value === '<all_urls>'
    ) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            message:
                'Permission origin must be a concrete HTTPS origin ending in /*',
        })
        return
    }

    const origin = value.slice(0, -2)
    if (!isSecureOrLocalUrl(origin)) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Permission origin must use HTTPS, except for localhost',
        })
    }
})

export const memexInstanceCapabilitiesSchema = z
    .object({
        emailAuth: z.boolean().optional(),
        realtime: z.boolean().optional(),
        providerRuntime: z.boolean().optional(),
        oauthProviders: z.array(z.string()).optional(),
        aiChat: z.boolean().optional(),
        mediaTranscription: z.boolean().optional(),
        crossInstanceCollaboration: z.boolean().optional(),
        socialContent: memexSocialProviderCapabilitiesSchema.optional(),
    })
    .passthrough()

export const memexInstanceDiscoverySchema = z
    .object({
        schemaVersion: z.literal(MEMEX_DISCOVERY_SCHEMA_VERSION),
        instanceId: z.string().uuid(),
        displayName: z.string().trim().min(1).max(120),
        serverVersion: memexVersionSchema,
        protocolVersion: z.number().int().positive(),
        minExtensionVersion: memexVersionSchema,
        maxExtensionVersion: memexVersionSchema.nullable(),
        recommendedExtensionVersion: memexVersionSchema,
        compatibilityUrl: publicUrlSchema,
        publicOrigin: publicUrlSchema,
        appUrl: publicUrlSchema,
        apiUrl: publicUrlSchema,
        functionsUrl: publicUrlSchema,
        providerRuntimeUrl: publicUrlSchema,
        transcriptionUrl: publicUrlSchema,
        publishableKey: z.string().min(1),
        authUrl: publicUrlSchema,
        extensionPairingUrl: publicUrlSchema,
        adminUrl: publicUrlSchema,
        serverUpdateUrl: publicUrlSchema,
        authApiUrl: publicUrlSchema,
        storageUrl: publicUrlSchema,
        realtimeUrl: realtimeUrlSchema,
        imagesUrl: publicUrlSchema,
        mediaUrl: publicUrlSchema,
        permissionOrigins: z.array(permissionOriginSchema).min(1),
        extensionIds: z.array(z.string().regex(/^[a-p]{32}$/)).min(1),
        capabilities: memexInstanceCapabilitiesSchema,
    })
    .passthrough()
    .superRefine((discovery, context) => {
        if (
            discovery.maxExtensionVersion &&
            compareMemexVersions(
                discovery.minExtensionVersion,
                discovery.maxExtensionVersion,
            ) > 0
        ) {
            context.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['maxExtensionVersion'],
                message: 'Maximum extension version cannot precede the minimum',
            })
        }

        if (
            compareMemexVersions(
                discovery.recommendedExtensionVersion,
                discovery.minExtensionVersion,
            ) < 0 ||
            (discovery.maxExtensionVersion &&
                compareMemexVersions(
                    discovery.recommendedExtensionVersion,
                    discovery.maxExtensionVersion,
                ) > 0)
        ) {
            context.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['recommendedExtensionVersion'],
                message:
                    'Recommended extension version must be in the supported range',
            })
        }

        const endpointOrigins = new Set(
            [
                discovery.publicOrigin,
                discovery.appUrl,
                discovery.apiUrl,
                discovery.functionsUrl,
                discovery.providerRuntimeUrl,
                discovery.transcriptionUrl,
                discovery.authUrl,
                discovery.extensionPairingUrl,
                discovery.adminUrl,
                discovery.serverUpdateUrl,
                discovery.authApiUrl,
                discovery.storageUrl,
                discovery.imagesUrl,
                discovery.mediaUrl,
            ].map((value) => new URL(value).origin),
        )
        const permissionOrigins = new Set(
            discovery.permissionOrigins.map((value) => value.slice(0, -2)),
        )

        for (const origin of endpointOrigins) {
            if (!permissionOrigins.has(origin)) {
                context.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['permissionOrigins'],
                    message: `Missing permission origin for ${origin}`,
                })
            }
        }

        for (const origin of permissionOrigins) {
            if (!endpointOrigins.has(origin)) {
                context.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['permissionOrigins'],
                    message: `Permission origin is not used by a discovered endpoint: ${origin}`,
                })
            }
        }
    })

export type MemexInstanceDiscovery = z.infer<
    typeof memexInstanceDiscoverySchema
>

export const memexClientTypeSchema = z.enum(MEMEX_CLIENT_TYPES)

export const memexClientDescriptorSchema = z
    .object({
        clientType: memexClientTypeSchema,
        clientVersion: memexVersionSchema,
        protocolMin: z.number().int().positive(),
        protocolMax: z.number().int().positive(),
        instanceId: z.string().uuid().optional(),
    })
    .superRefine((client, context) => {
        if (client.protocolMin > client.protocolMax) {
            context.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['protocolMax'],
                message: 'Maximum protocol version cannot precede the minimum',
            })
        }
    })

export type MemexClientDescriptor = z.infer<typeof memexClientDescriptorSchema>

export const memexCompatibilityStatusSchema = z.enum(
    MEMEX_COMPATIBILITY_STATUSES,
)

export type MemexCompatibilityStatus = z.infer<
    typeof memexCompatibilityStatusSchema
>

export type MemexCompatibilityResult = {
    status: MemexCompatibilityStatus
    blocked: boolean
    componentToUpdate: 'extension' | 'server' | null
    clientVersion: MemexVersion
    serverVersion: MemexVersion
    protocolVersion: number
    minExtensionVersion: MemexVersion
    maxExtensionVersion: MemexVersion | null
    recommendedExtensionVersion: MemexVersion
}

export const memexCompatibilityErrorEnvelopeSchema = z.object({
    error: z.literal('memex_incompatible_client'),
    errorCode: memexCompatibilityStatusSchema,
    message: z.string().min(1),
    blocked: z.boolean(),
    componentToUpdate: z.enum(['extension', 'server']).nullable(),
    clientVersion: memexVersionSchema,
    serverVersion: memexVersionSchema,
    protocolVersion: z.number().int().positive(),
    minExtensionVersion: memexVersionSchema,
    maxExtensionVersion: memexVersionSchema.nullable(),
    recommendedExtensionVersion: memexVersionSchema,
    compatibilityRecordId: z.string().min(1),
    helpUrl: publicUrlSchema.optional(),
})

export type MemexCompatibilityErrorEnvelope = z.infer<
    typeof memexCompatibilityErrorEnvelopeSchema
>

export const memexCompatibilityResponseSchema = z.object({
    status: memexCompatibilityStatusSchema,
    blocked: z.boolean(),
    componentToUpdate: z.enum(['extension', 'server']).nullable(),
    message: z.string().min(1),
    clientVersion: memexVersionSchema,
    serverVersion: memexVersionSchema,
    protocolVersion: z.number().int().positive(),
    minExtensionVersion: memexVersionSchema,
    maxExtensionVersion: memexVersionSchema.nullable(),
    recommendedExtensionVersion: memexVersionSchema,
    compatibilityRecordId: z.string().min(1),
    helpUrl: publicUrlSchema.optional(),
})

export type MemexCompatibilityResponse = z.infer<
    typeof memexCompatibilityResponseSchema
>

export function evaluateMemexCompatibility(params: {
    discovery: MemexInstanceDiscovery
    client: MemexClientDescriptor
}): MemexCompatibilityResult {
    const discovery = memexInstanceDiscoverySchema.parse(params.discovery)
    const client = memexClientDescriptorSchema.parse(params.client)
    const base = {
        clientVersion: client.clientVersion,
        serverVersion: discovery.serverVersion,
        protocolVersion: discovery.protocolVersion,
        minExtensionVersion: discovery.minExtensionVersion,
        maxExtensionVersion: discovery.maxExtensionVersion,
        recommendedExtensionVersion: discovery.recommendedExtensionVersion,
    }

    if (discovery.protocolVersion > client.protocolMax) {
        return {
            ...base,
            status: 'extension_update_required',
            blocked: true,
            componentToUpdate: 'extension',
        }
    }

    if (discovery.protocolVersion < client.protocolMin) {
        return {
            ...base,
            status: 'server_update_required',
            blocked: true,
            componentToUpdate: 'server',
        }
    }

    if (
        compareMemexVersions(
            client.clientVersion,
            discovery.minExtensionVersion,
        ) < 0
    ) {
        return {
            ...base,
            status: 'extension_update_required',
            blocked: true,
            componentToUpdate: 'extension',
        }
    }

    if (
        discovery.maxExtensionVersion &&
        compareMemexVersions(
            client.clientVersion,
            discovery.maxExtensionVersion,
        ) > 0
    ) {
        return {
            ...base,
            status: 'server_update_required',
            blocked: true,
            componentToUpdate: 'server',
        }
    }

    if (
        compareMemexVersions(
            client.clientVersion,
            discovery.recommendedExtensionVersion,
        ) < 0
    ) {
        return {
            ...base,
            status: 'extension_update_recommended',
            blocked: false,
            componentToUpdate: 'extension',
        }
    }

    return {
        ...base,
        status: 'compatible',
        blocked: false,
        componentToUpdate: null,
    }
}
