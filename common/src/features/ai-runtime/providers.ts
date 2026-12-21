import type { AiRuntimeJsonObject } from './json'
import type { AiRuntimeProvider } from './types'

export { AI_RUNTIME_PROVIDERS, type AiRuntimeProvider } from './types'

export const AI_RUNTIME_SUBSCRIPTION_PROVIDERS = [
    'codex',
    'claude',
    'grok',
    'muse',
    'kimi',
] as const satisfies readonly AiRuntimeProvider[]

export function aiRuntimeProviderSupportsSubscription(
    provider: AiRuntimeProvider,
): boolean {
    return (
        AI_RUNTIME_SUBSCRIPTION_PROVIDERS as readonly AiRuntimeProvider[]
    ).includes(provider)
}

export const AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID =
    '__provider_account_default__'

export interface AiRuntimeModel {
    id: string
    name: string
    provider: AiRuntimeProvider
    isDefault: boolean
    usesProviderAccountDefault?: boolean
    contextWindowTokens?: number
    supportsThinking?: boolean
    metadata?: AiRuntimeModelMetadata
}

export type AiRuntimeModelMetadata = AiRuntimeJsonObject & {
    /** True only when the provider's own model list offers a fast speed. */
    supportsFastMode?: boolean
    /** The provider's service tier ID for the fast speed (Codex). */
    fastServiceTier?: string
}

export const AI_RUNTIME_EXECUTION_SPEEDS = ['standard', 'fast'] as const

/** Sent as `metadata.speed` on an execution request; standard when absent. */
export type AiRuntimeExecutionSpeed =
    (typeof AI_RUNTIME_EXECUTION_SPEEDS)[number]

export const AI_RUNTIME_AUTH_MODES = ['subscription', 'api_key'] as const

export type AiRuntimeAuthMode = (typeof AI_RUNTIME_AUTH_MODES)[number]

export type AiRuntimeConnectionStatus =
    | 'pending'
    | 'connected'
    | 'reauthentication_required'
    | 'invalid'
    | 'revoked'

export type AiRuntimeSessionStateMode =
    | 'provider_hosted'
    | 'encrypted_bundle'
    | 'stateless'

export type AiRuntimeCancellationMode =
    | 'immediate'
    | 'cooperative'
    | 'unsupported'

export type AiRuntimeApprovalMode =
    | 'native_resume'
    | 'live_process'
    | 'unsupported'

export interface AiRuntimeCapabilitySnapshot {
    version: 1
    provider: AiRuntimeProvider
    runtimeVersion: string
    adapterVersion: string
    capturedAt: string
    supportedAuthModes: AiRuntimeAuthMode[]
    sessionStateMode: AiRuntimeSessionStateMode
    supportsSessionResume: boolean
    supportsSteering: boolean
    cancellationMode: AiRuntimeCancellationMode
    approvalMode: AiRuntimeApprovalMode
    supportsMcp: boolean
    supportsRemoteMcp: boolean
    supportsLocalMcp: boolean
    supportsNativeWeb: boolean
    supportsShell: boolean
    supportsFilesystem: boolean
    supportsStructuredOutput: boolean
    metadata?: AiRuntimeJsonObject
}

export interface AiRuntimeProviderAccountIdentity {
    providerAccountId?: string
    email?: string
    displayName?: string
    organizationId?: string
}

export interface AiRuntimeCredentialReference {
    id: string
    encryptedSecretId: string
    version: number
}

export interface AiRuntimeConnection {
    id: string
    userId: string
    provider: AiRuntimeProvider
    authMode: AiRuntimeAuthMode
    status: AiRuntimeConnectionStatus
    account: AiRuntimeProviderAccountIdentity
    /** Absent while an interactive subscription login is still pending. */
    credential?: AiRuntimeCredentialReference
    capabilities: AiRuntimeCapabilitySnapshot
    createdAt: string
    updatedAt: string
    validatedAt?: string
    invalidatedAt?: string
    error?: string
    metadata?: AiRuntimeJsonObject
}

export type AiProviderConnectionSummary = {
    id: string
    provider: AiRuntimeProvider | 'openrouter'
    authMode: AiRuntimeAuthMode
    status: AiRuntimeConnectionStatus
}
