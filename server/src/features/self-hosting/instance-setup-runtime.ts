import { z } from 'zod'
import { buildFeatureEnvironment } from '../../../launcher/feature-environment.mjs'
import type { SelfHostedServerConfig } from './config'
import { RequestBodyError } from './http'
import type { InstanceAuthAdminService } from './instance-auth-service'
import type { InstanceRestartService } from './instance-restart-service'
import {
    PROVIDER_NAMES,
    SIGN_UP_PROVIDERS,
    type ProviderVerification,
} from './provider-verification'
import type { InstanceSetupStorage } from './storage/instance-setup-storage'

export const settingField = z
    .string()
    .trim()
    .max(4096)
    .regex(/^[^\p{Cc}]*$/u)
    .optional()
    .transform((value) => value ?? '')

const adminClaimSchema = z.object({
    email: z.string().trim().toLowerCase().email().max(320),
    password: z.string().min(12).max(1024),
})

const featuresSchema = z.object({
    openRouterApiKey: settingField,
    socialProviderMode: z.enum(['disabled', 'memex', 'socialcrawl']),
    socialProviderKey: settingField,
    memexSocialProviderRapidApiHost: settingField,
    googleClientId: settingField,
    googleClientSecret: settingField,
    githubClientId: settingField,
    githubClientSecret: settingField,
    twitterClientId: settingField,
    twitterClientSecret: settingField,
})
type Features = z.infer<typeof featuresSchema>

export type InstanceSetupState = {
    needsAdmin: boolean
    instanceSetupPending: boolean
    publicOrigin: string
    oauthProviders: string[]
    defaults: {
        socialProviderMode: 'disabled'
    }
}

// Thrown when the settings were saved but the services did not restart.
export class InstanceRestartError extends Error {
    constructor(
        readonly managedBySystemd: boolean,
        options: { cause: unknown },
    ) {
        super('Memex could not restart its services', options)
    }

    get command(): string {
        return this.managedBySystemd
            ? 'sudo systemctl restart memex.target'
            : 'memex restart'
    }
}

const PROVIDER_SETTING_NAMES = [
    'GOOGLE_CLIENT_ID',
    'GITHUB_CLIENT_ID',
    'APPLE_CLIENT_ID',
    'TWITTER_CLIENT_ID',
    'FACEBOOK_CLIENT_ID',
    'SOCIALCRAWL_API_KEY',
    'OPENROUTER_API_KEY',
]

function validateFeatures(features: Features) {
    for (const provider of SIGN_UP_PROVIDERS) {
        const clientId = features[`${provider}ClientId`]
        const clientSecret = features[`${provider}ClientSecret`]
        if (Boolean(clientId) !== Boolean(clientSecret)) {
            throw new RequestBodyError(
                `${PROVIDER_NAMES[provider]} sign-up requires a client ID and a client secret.`,
                400,
            )
        }
    }
    if (
        features.socialProviderMode === 'socialcrawl' &&
        !features.socialProviderKey
    ) {
        throw new RequestBodyError(
            'Enter the SocialCrawl API key, or turn the social provider off.',
            400,
        )
    }
}

// First-run setup of a self-hosted instance: the first admin claims it, then
// chooses its sign-up providers, AI and social content settings.
export function createInstanceSetupRuntime(params: {
    config: SelfHostedServerConfig
    storage: InstanceSetupStorage
    restartService: InstanceRestartService
    authAdmin: InstanceAuthAdminService
    providerVerification: ProviderVerification
    env?: NodeJS.ProcessEnv
}) {
    const env = params.env ?? process.env
    const { authAdmin, providerVerification } = params
    let claimingAdmin = false
    let applyingFeatures = false
    // Set once this process asked to be restarted; it stops soon after.
    let restartRequested = false

    const isInstanceSetupPending = async () =>
        params.config.adminEmails.length > 0 &&
        params.storage.canWriteEnvironment &&
        (await params.storage.isInstanceSetupPending())

    const assertInstanceSetupPending = async () => {
        if (applyingFeatures || !(await isInstanceSetupPending())) {
            throw new RequestBodyError(
                'The instance settings step is already finished.',
                409,
            )
        }
    }

    return {
        async state(): Promise<InstanceSetupState> {
            if (restartRequested) {
                throw new RequestBodyError('Memex is restarting.', 503)
            }
            return {
                needsAdmin:
                    params.config.adminEmails.length === 0 &&
                    params.storage.canWriteEnvironment,
                instanceSetupPending: await isInstanceSetupPending(),
                publicOrigin: params.config.discovery.publicOrigin,
                oauthProviders:
                    params.config.discovery.capabilities.oauthProviders ?? [],
                defaults: { socialProviderMode: 'disabled' },
            }
        },

        async claimAdmin(input: unknown): Promise<{ email: string }> {
            const parsed = adminClaimSchema.safeParse(input)
            if (!parsed.success) {
                const passwordIssue = parsed.error.issues.some(
                    (issue) => issue.path[0] === 'password',
                )
                throw new RequestBodyError(
                    passwordIssue
                        ? 'The password must contain at least 12 characters.'
                        : 'Enter a valid email address.',
                    400,
                )
            }
            if (claimingAdmin || params.config.adminEmails.length > 0) {
                throw new RequestBodyError(
                    'This instance already has an admin.',
                    409,
                )
            }
            if (!params.storage.canWriteEnvironment) {
                throw new RequestBodyError(
                    'This deployment manages its own configuration. Set MEMEX_ADMIN_EMAILS in its environment.',
                    409,
                )
            }
            claimingAdmin = true
            try {
                const { email, password } = parsed.data
                const result = await authAdmin.createConfirmedUser({
                    email,
                    password,
                })
                // A public sign-up could have taken this address. Only reuse
                // it when the password belongs to its confirmed account.
                if (
                    result === 'exists' &&
                    !(await authAdmin.isConfirmedPasswordAccount({
                        email,
                        password,
                    }))
                ) {
                    throw new RequestBodyError(
                        'An account already uses this email. Enter its password to make it the admin.',
                        409,
                    )
                }
                // The settings form starts empty, so finishing it would clear
                // provider settings that were set by hand.
                if (
                    !(await params.storage.hasEnvironmentValue(
                        PROVIDER_SETTING_NAMES,
                    ))
                ) {
                    await params.storage.writeInstanceSetupPending()
                }
                await params.storage.updateEnvironment({
                    MEMEX_ADMIN_EMAILS: email,
                })
                params.config.adminEmails.splice(
                    0,
                    params.config.adminEmails.length,
                    email,
                )
                return { email }
            } finally {
                claimingAdmin = false
            }
        },

        // Saves the settings, marks the step finished and restarts the
        // services when the running ones do not have these values yet.
        async applyFeatures(
            adminEmail: string,
            input: unknown,
        ): Promise<{ restarting: boolean }> {
            await assertInstanceSetupPending()
            const parsed = featuresSchema.safeParse(input)
            if (!parsed.success) {
                throw new RequestBodyError(
                    'The instance settings are invalid.',
                    400,
                )
            }
            const features = parsed.data
            validateFeatures(features)
            for (const provider of SIGN_UP_PROVIDERS) {
                const clientId = features[`${provider}ClientId`]
                if (clientId) {
                    providerVerification.assertVerified(
                        provider,
                        clientId,
                        features[`${provider}ClientSecret`],
                    )
                }
            }
            applyingFeatures = true
            try {
                const values = buildFeatureEnvironment(features)
                const changed = await params.storage.updateEnvironment(values)
                const restarting =
                    changed ||
                    Object.entries(values).some(
                        ([name, value]) => (env[name] ?? '') !== value,
                    )
                await params.storage.writeInstanceSetupComplete(adminEmail)
                if (restarting) {
                    try {
                        await params.restartService.restart()
                        restartRequested = true
                    } catch (error) {
                        // The step stays open so the admin can retry.
                        await params.storage.writeInstanceSetupPending()
                        throw new InstanceRestartError(
                            await params.restartService.managedBySystemd(),
                            { cause: error },
                        )
                    }
                }
                providerVerification.clear()
                return { restarting }
            } finally {
                applyingFeatures = false
            }
        },
    }
}

export type InstanceSetupRuntime = ReturnType<typeof createInstanceSetupRuntime>
