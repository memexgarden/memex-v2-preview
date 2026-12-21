import {
    MEMEX_PROTOCOL_VERSION,
    type MemexInstanceDiscovery,
} from '@app/common/features/self-hosting/contracts'
import { buildMemexInstanceDiscovery } from '@app/common/features/self-hosting/discovery'
import { resolveMemexServicesOrigin } from '../memex-services/services/create-memex-services-client'
import { memexVersionSchema } from '@app/common/features/self-hosting/version'
import { MEMEX_PUBLIC_ENDPOINT_PATHS } from '@app/common/features/self-hosting/endpoints'
import { z } from 'zod'
import { getSocialContentProviderCapabilities } from '../social-content/types'
import { resolveApiRouting } from './api-routing'

export const MEMEX_DISCOVERY_PATH = MEMEX_PUBLIC_ENDPOINT_PATHS.discovery

// The default comes before the transform: zod 4 returns a later default as is,
// and the text 'false' would count as true.
const booleanEnvironmentValueSchema = (defaultValue: 'true' | 'false') =>
    z
        .enum(['true', 'false'])
        .default(defaultValue)
        .transform((value) => value === 'true')

const optionalBooleanEnvironmentValueSchema = z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true')

const httpUrlSchema = z
    .string()
    .url()
    .refine(
        (value) => {
            const protocol = new URL(value).protocol
            return protocol === 'http:' || protocol === 'https:'
        },
        { message: 'Internal upstream URLs must use HTTP or HTTPS' },
    )

const optionalHttpUrlSchema = z.preprocess(
    (value) =>
        typeof value === 'string' && value.trim() === '' ? undefined : value,
    httpUrlSchema.optional(),
)

const environmentSchema = z.object({
    HOST: z.string().trim().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().positive().max(65_535).default(3210),
    MEMEX_INSTANCE_ID: z.string().uuid(),
    MEMEX_INSTANCE_NAME: z.string().trim().min(1).max(120).default('Memex'),
    MEMEX_PUBLIC_ORIGIN: z.string().url(),
    MEMEX_SERVER_VERSION: memexVersionSchema,
    MEMEX_MIN_EXTENSION_VERSION: memexVersionSchema,
    MEMEX_MAX_EXTENSION_VERSION: memexVersionSchema.optional(),
    MEMEX_RECOMMENDED_EXTENSION_VERSION: memexVersionSchema.optional(),
    MEMEX_COMPATIBILITY_RECORD_ID: z.string().trim().min(1).optional(),
    MEMEX_UPDATE_HELP_URL: z.string().url().optional(),
    MEMEX_PUBLISHABLE_KEY: z.string().trim().min(1),
    MEMEX_EMAIL_AUTH_ENABLED: booleanEnvironmentValueSchema('true'),
    MEMEX_REALTIME_ENABLED: booleanEnvironmentValueSchema('true'),
    MEMEX_PROVIDER_RUNTIME_ENABLED: booleanEnvironmentValueSchema('true'),
    MEMEX_OAUTH_PROVIDERS: z.string().default(''),
    MEMEX_AI_CHAT_ENABLED: optionalBooleanEnvironmentValueSchema,
    MEMEX_MEDIA_TRANSCRIPTION_ENABLED: optionalBooleanEnvironmentValueSchema,
    MEMEX_CORS_ALLOWED_ORIGINS: z.string().default(''),
    MEMEX_EXTENSION_IDS: z.string().default('jafcdndekgfbdajgmkiogbjackacckdp'),
    MEMEX_ADMIN_EMAILS: z.string().default(''),
    MEMEX_PAIRING_TTL_SECONDS: z.coerce
        .number()
        .int()
        .min(60)
        .max(15 * 60)
        .default(5 * 60),
    MEMEX_MAX_REQUEST_BODY_BYTES: z.coerce
        .number()
        .int()
        .positive()
        .max(100 * 1024 * 1024)
        .default(25 * 1024 * 1024),
    MEMEX_VIEWER_PROXY_CLEAR_SITE_DATA: booleanEnvironmentValueSchema('false'),
    MEMEX_WEB_ROOT: z.string().trim().min(1).optional(),
    MEMEX_STATE_ROOT: z.string().trim().min(1).default('/var/lib/memex'),
    MEMEX_RELEASE_MANIFEST_URL: z.string().url().optional(),
    MEMEX_RELEASE_PUBLIC_KEY: z.string().optional(),
    MEMEX_RELEASE_PUBLIC_KEY_FILE: z.string().trim().min(1).optional(),
    MEMEX_RELEASE_KEY_ID: z.string().trim().min(1).optional(),
    MEMEX_RELEASE_CHANNEL: z.enum(['stable', 'beta']).default('stable'),
    MEMEX_SCHEMA_VERSION: z.coerce.number().int().nonnegative().default(0),
    MEMEX_API_URL: httpUrlSchema,
    MEMEX_SERVICE_ROLE_KEY: z.string().trim().min(1),
    REST_ORIGIN: optionalHttpUrlSchema,
    STORAGE_ORIGIN: optionalHttpUrlSchema,
    REALTIME_ORIGIN: optionalHttpUrlSchema,
    MEMEX_INTERNAL_REST_URL: optionalHttpUrlSchema,
    MEMEX_INTERNAL_STORAGE_URL: optionalHttpUrlSchema,
    MEMEX_INTERNAL_REALTIME_URL: optionalHttpUrlSchema,
    FUNCTIONS_ORIGIN: optionalHttpUrlSchema,
    ALWAYS_ON_FUNCTIONS_ORIGIN: optionalHttpUrlSchema,
    SERVERLESS_FUNCTIONS_ORIGIN: optionalHttpUrlSchema,
    BACKGROUND_WORKERS_URL: optionalHttpUrlSchema,
    BACKGROUND_WORKER_SERVICE_TOKEN: z.string().default(''),
    PROVIDER_RUNTIME_ORIGIN: optionalHttpUrlSchema,
    PROVIDER_RUNTIME_URL: httpUrlSchema,
    TRANSCRIPTION_ORIGIN: optionalHttpUrlSchema,
    MEMEX_TRANSCRIPTION_RUNTIME_URL: httpUrlSchema,
    HUGGING_FACE_ORIGIN: optionalHttpUrlSchema,
    MEMEX_MODEL_ORIGIN: httpUrlSchema.default('https://huggingface.co'),
    IMAGE_BUCKET: z.string().trim().min(1).default('images'),
    MEMEX_STORAGE_WRITES_PAUSED: z.string().optional(),
    MEMEX_STORAGE_GATEWAY_SECRET: z.string().optional(),
    STORAGE_GATEWAY_SECRET: z.string().optional(),
    MEMEX_AUTH_GATEWAY_SECRET: z.string().optional(),
    OPENROUTER_KEY_ENCRYPTION_KEY: z.string().default(''),
    MEMEX_SERVICES_URL: z.string().default(''),
})

export type SelfHostedServerConfig = {
    host: string
    port: number
    discovery: MemexInstanceDiscovery
    compatibilityRecordId: string
    updateHelpUrl?: string
    allowedCorsOrigins: string[]
    allowedExtensionOrigins: string[]
    allowedExtensionIds: string[]
    adminEmails: string[]
    pairingTtlMs: number
    maxRequestBodyBytes: number
    viewerProxyClearSiteData: boolean
    webRoot?: string
    stateRoot: string
    operationsDirectory: string
    releaseManifestUrl?: string
    releasePublicKey?: string
    releasePublicKeyFile?: string
    releaseKeyId?: string
    releaseChannel: 'stable' | 'beta'
    schemaVersion: number
    imageBucket: string
    storageWritesPaused: boolean
    storageGatewaySecret?: string
    useDedicatedStorageGateway: boolean
    openRouterKeyEncryptionKey: string
    memexServicesOrigin: string
    backgroundWorkerServiceToken: string
    upstreams: {
        gateway: string
        rest: string
        storage: string
        realtime: string
        auth: string
        functions?: string
        alwaysOnFunctions?: string
        serverlessFunctions?: string
        backgroundWorkers?: string
        providerRuntime: string
        transcriptionRuntime: string
        modelOrigin: string
    }
}

function withoutTrailingSlash(value: string): string {
    return value.replace(/\/$/, '')
}

function parseCsv(value: string): string[] {
    return value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
}

export function loadSelfHostedServerConfig(
    environment: NodeJS.ProcessEnv = process.env,
): SelfHostedServerConfig {
    const parsed = environmentSchema.parse(environment)
    const publicOriginUrl = new URL(parsed.MEMEX_PUBLIC_ORIGIN)
    const isLocal = ['localhost', '127.0.0.1', '::1'].includes(
        publicOriginUrl.hostname,
    )
    if (publicOriginUrl.protocol !== 'https:' && !isLocal) {
        throw new Error(
            'MEMEX_PUBLIC_ORIGIN must use HTTPS except for a local development host',
        )
    }

    if (
        Boolean(parsed.ALWAYS_ON_FUNCTIONS_ORIGIN) !==
        Boolean(parsed.SERVERLESS_FUNCTIONS_ORIGIN)
    ) {
        throw new Error(
            'ALWAYS_ON_FUNCTIONS_ORIGIN and SERVERLESS_FUNCTIONS_ORIGIN must be configured together',
        )
    }

    const apiRouting = resolveApiRouting((name) => environment[name])
    const recommendedExtensionVersion =
        parsed.MEMEX_RECOMMENDED_EXTENSION_VERSION ??
        parsed.MEMEX_MIN_EXTENSION_VERSION

    const discovery = buildMemexInstanceDiscovery({
        instanceId: parsed.MEMEX_INSTANCE_ID,
        displayName: parsed.MEMEX_INSTANCE_NAME,
        serverVersion: parsed.MEMEX_SERVER_VERSION,
        protocolVersion: MEMEX_PROTOCOL_VERSION,
        minExtensionVersion: parsed.MEMEX_MIN_EXTENSION_VERSION,
        maxExtensionVersion: parsed.MEMEX_MAX_EXTENSION_VERSION ?? null,
        recommendedExtensionVersion,
        publicOrigin: publicOriginUrl.origin,
        publishableKey: parsed.MEMEX_PUBLISHABLE_KEY,
        extensionIds: parseCsv(parsed.MEMEX_EXTENSION_IDS),
        capabilities: {
            emailAuth: parsed.MEMEX_EMAIL_AUTH_ENABLED,
            realtime: parsed.MEMEX_REALTIME_ENABLED,
            providerRuntime: parsed.MEMEX_PROVIDER_RUNTIME_ENABLED,
            oauthProviders: Array.from(
                new Set([
                    'chatgpt',
                    'claude',
                    'grok',
                    ...parseCsv(parsed.MEMEX_OAUTH_PROVIDERS),
                ]),
            ),
            aiChat: parsed.MEMEX_AI_CHAT_ENABLED,
            mediaTranscription: parsed.MEMEX_MEDIA_TRANSCRIPTION_ENABLED,
            crossInstanceCollaboration: false,
            socialContent: getSocialContentProviderCapabilities(
                (key) => environment[key],
            ),
        },
    })
    const publicOrigin = discovery.publicOrigin
    const gatewayOrigin = withoutTrailingSlash(parsed.MEMEX_API_URL)
    const explicitStorageOrigin =
        parsed.STORAGE_ORIGIN ?? parsed.MEMEX_INTERNAL_STORAGE_URL
    const storageGatewaySecret =
        parsed.MEMEX_STORAGE_GATEWAY_SECRET?.trim() ||
        parsed.STORAGE_GATEWAY_SECRET?.trim() ||
        parsed.MEMEX_AUTH_GATEWAY_SECRET?.trim() ||
        undefined

    return {
        host: parsed.HOST,
        port: parsed.PORT,
        discovery,
        compatibilityRecordId:
            parsed.MEMEX_COMPATIBILITY_RECORD_ID ??
            `${parsed.MEMEX_SERVER_VERSION}:protocol-${MEMEX_PROTOCOL_VERSION}`,
        updateHelpUrl: parsed.MEMEX_UPDATE_HELP_URL,
        allowedCorsOrigins: Array.from(
            new Set([
                publicOrigin,
                ...parseCsv(parsed.MEMEX_CORS_ALLOWED_ORIGINS),
            ]),
        ),
        allowedExtensionOrigins: parseCsv(parsed.MEMEX_EXTENSION_IDS).map(
            (extensionId) => `chrome-extension://${extensionId}`,
        ),
        allowedExtensionIds: parseCsv(parsed.MEMEX_EXTENSION_IDS),
        adminEmails: parseCsv(parsed.MEMEX_ADMIN_EMAILS).map((email) =>
            email.toLowerCase(),
        ),
        pairingTtlMs: parsed.MEMEX_PAIRING_TTL_SECONDS * 1000,
        maxRequestBodyBytes: parsed.MEMEX_MAX_REQUEST_BODY_BYTES,
        viewerProxyClearSiteData: parsed.MEMEX_VIEWER_PROXY_CLEAR_SITE_DATA,
        webRoot: parsed.MEMEX_WEB_ROOT,
        stateRoot: parsed.MEMEX_STATE_ROOT,
        operationsDirectory: `${withoutTrailingSlash(parsed.MEMEX_STATE_ROOT)}/operations`,
        releaseManifestUrl: parsed.MEMEX_RELEASE_MANIFEST_URL,
        releasePublicKey: parsed.MEMEX_RELEASE_PUBLIC_KEY?.trim() || undefined,
        releasePublicKeyFile: parsed.MEMEX_RELEASE_PUBLIC_KEY_FILE,
        releaseKeyId: parsed.MEMEX_RELEASE_KEY_ID,
        releaseChannel: parsed.MEMEX_RELEASE_CHANNEL,
        schemaVersion: parsed.MEMEX_SCHEMA_VERSION,
        imageBucket: parsed.IMAGE_BUCKET,
        storageWritesPaused: parsed.MEMEX_STORAGE_WRITES_PAUSED === '1',
        storageGatewaySecret,
        useDedicatedStorageGateway: Boolean(explicitStorageOrigin),
        openRouterKeyEncryptionKey: parsed.OPENROUTER_KEY_ENCRYPTION_KEY,
        memexServicesOrigin: resolveMemexServicesOrigin(
            parsed.MEMEX_SERVICES_URL,
        ),
        backgroundWorkerServiceToken: parsed.BACKGROUND_WORKER_SERVICE_TOKEN,
        upstreams: {
            gateway: gatewayOrigin,
            rest: withoutTrailingSlash(
                parsed.REST_ORIGIN ??
                    parsed.MEMEX_INTERNAL_REST_URL ??
                    apiRouting.restUrl ??
                    gatewayOrigin,
            ),
            storage: withoutTrailingSlash(
                explicitStorageOrigin ?? apiRouting.storageUrl ?? gatewayOrigin,
            ),
            realtime: withoutTrailingSlash(
                parsed.REALTIME_ORIGIN ??
                    parsed.MEMEX_INTERNAL_REALTIME_URL ??
                    gatewayOrigin,
            ),
            auth: apiRouting.authUrl,
            functions: parsed.FUNCTIONS_ORIGIN
                ? withoutTrailingSlash(parsed.FUNCTIONS_ORIGIN)
                : undefined,
            alwaysOnFunctions: parsed.ALWAYS_ON_FUNCTIONS_ORIGIN
                ? withoutTrailingSlash(parsed.ALWAYS_ON_FUNCTIONS_ORIGIN)
                : undefined,
            serverlessFunctions: parsed.SERVERLESS_FUNCTIONS_ORIGIN
                ? withoutTrailingSlash(parsed.SERVERLESS_FUNCTIONS_ORIGIN)
                : undefined,
            backgroundWorkers: parsed.BACKGROUND_WORKERS_URL
                ? withoutTrailingSlash(parsed.BACKGROUND_WORKERS_URL)
                : undefined,
            providerRuntime: withoutTrailingSlash(
                parsed.PROVIDER_RUNTIME_ORIGIN ?? parsed.PROVIDER_RUNTIME_URL,
            ),
            transcriptionRuntime: withoutTrailingSlash(
                parsed.TRANSCRIPTION_ORIGIN ??
                    parsed.MEMEX_TRANSCRIPTION_RUNTIME_URL,
            ),
            modelOrigin: withoutTrailingSlash(
                parsed.HUGGING_FACE_ORIGIN ?? parsed.MEMEX_MODEL_ORIGIN,
            ),
        },
    }
}
