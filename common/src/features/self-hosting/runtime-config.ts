import { z } from 'zod'
import {
    memexInstanceCapabilitiesSchema,
    type MemexInstanceDiscovery,
} from './contracts'
import { resolveMemexPublicEndpoints } from './endpoints'
import { memexVersionSchema } from './version'
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from './runtime-config-global'

export { MEMEX_RUNTIME_CONFIG_GLOBAL }

export const MEMEX_RUNTIME_CONFIG_SCHEMA_VERSION = 2

export const memexWebRuntimeConfigSchema = z.object({
    schemaVersion: z.literal(MEMEX_RUNTIME_CONFIG_SCHEMA_VERSION),
    instanceId: z.string().uuid(),
    displayName: z.string().trim().min(1),
    publicOrigin: z.string().url(),
    discoveryUrl: z.string().url(),
    adminUrl: z.string().url(),
    extensionPairingUrl: z.string().url(),
    extensionId: z.string().regex(/^[a-p]{32}$/),
    publishableKey: z.string().min(1),
    authStorageKey: z.string().min(1).optional(),
    functionsUrl: z.string().url(),
    providerRuntimeUrl: z.string().url(),
    transcriptionUrl: z.string().url(),
    imagesUrl: z.string().url(),
    mediaUrl: z.string().url(),
    capabilities: memexInstanceCapabilitiesSchema,
    serverVersion: memexVersionSchema,
    protocolVersion: z.number().int().positive(),
})

export type MemexWebRuntimeConfig = z.infer<typeof memexWebRuntimeConfigSchema>

export function createMemexWebRuntimeConfig(
    discovery: MemexInstanceDiscovery,
    authStorageKey?: string,
): MemexWebRuntimeConfig {
    const endpoints = resolveMemexPublicEndpoints(discovery.publicOrigin)
    return memexWebRuntimeConfigSchema.parse({
        ...discovery,
        ...endpoints,
        schemaVersion: MEMEX_RUNTIME_CONFIG_SCHEMA_VERSION,
        extensionId: discovery.extensionIds[0],
        imagesUrl: endpoints.mediaUrl,
        authStorageKey,
    })
}

export function renderMemexRuntimeConfigScript(
    discovery: MemexInstanceDiscovery,
    authStorageKey?: string,
): string {
    const runtimeConfig = createMemexWebRuntimeConfig(discovery, authStorageKey)
    const serializedConfig = JSON.stringify(runtimeConfig).replaceAll(
        '<',
        '\\u003c',
    )
    const serializedGlobals = JSON.stringify({
        MEMEX_PUBLIC_ORIGIN: runtimeConfig.publicOrigin,
        MEMEX_PUBLISHABLE_KEY: runtimeConfig.publishableKey,
    }).replaceAll('<', '\\u003c')
    return [
        `globalThis.${MEMEX_RUNTIME_CONFIG_GLOBAL} = ${serializedConfig};`,
        `Object.assign(globalThis, ${serializedGlobals});`,
        '',
    ].join('\n')
}

export type GlobalWithMemexWebRuntimeConfig = typeof globalThis & {
    [MEMEX_RUNTIME_CONFIG_GLOBAL]?: MemexWebRuntimeConfig
}
