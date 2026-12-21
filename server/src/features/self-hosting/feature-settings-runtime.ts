import { Effect } from 'effect'
import { z } from 'zod'
import type { InstanceFeatureSettings } from '@app/common/features/self-hosting/feature-settings'
import { buildFeatureEnvironment } from '../../../launcher/feature-environment.mjs'
import type { MemexServicesCredentialLogic } from '../memex-services/logic/memex-services-credential-logic'
import { RequestBodyError } from './http'
import type { InstanceRestartService } from './instance-restart-service'
import { InstanceRestartError, settingField } from './instance-setup-runtime'
import { assertOpenRouterKey } from './openrouter-key-service'
import {
    PROVIDER_NAMES,
    SIGN_UP_PROVIDERS,
    type ProviderVerification,
} from './provider-verification'
import type { InstanceSetupStorage } from './storage/instance-setup-storage'

const featureUpdateSchema = z.discriminatedUnion('setting', [
    z.object({ setting: z.literal('openRouter'), apiKey: settingField }),
    z.object({
        setting: z.literal('signInProvider'),
        provider: z.enum(SIGN_UP_PROVIDERS),
        clientId: settingField,
        clientSecret: settingField,
    }),
])

const STARTED_AT = Math.round(performance.timeOrigin)
const PROVIDER_LIST = 'MEMEX_OAUTH_PROVIDERS'
const OPENROUTER_VARIABLES = ['OPENROUTER_API_KEY', 'MEMEX_AI_CHAT_ENABLED']

function pick(
    values: Record<string, string>,
    matches: (name: string) => boolean,
): Record<string, string> {
    return Object.fromEntries(
        Object.entries(values).filter(([name]) => matches(name)),
    )
}

const providerPrefix = (provider: string) => `${provider.toUpperCase()}_`
const SIGN_IN_VARIABLES = [
    PROVIDER_LIST,
    ...Object.keys(
        buildFeatureEnvironment({ socialProviderMode: 'disabled' }),
    ).filter((name) =>
        SIGN_UP_PROVIDERS.some((provider) =>
            name.startsWith(providerPrefix(provider)),
        ),
    ),
]

// The OpenRouter key and the sign-in providers after first-run setup. A save
// changes only the variables of its own setting.
export function createFeatureSettingsRuntime(params: {
    storage: InstanceSetupStorage
    restartService: InstanceRestartService
    providerVerification: ProviderVerification
    memexServicesCredentials: Pick<
        MemexServicesCredentialLogic,
        'readCredentialKind'
    >
    env?: NodeJS.ProcessEnv
}) {
    const env = params.env ?? process.env
    const { storage, restartService, providerVerification } = params

    const read = (): Effect.Effect<InstanceFeatureSettings, unknown> =>
        Effect.gen(function* () {
            const editable = storage.canWriteEnvironment
            const saved = editable
                ? yield* Effect.tryPromise({
                      try: () => storage.readEnvironment(),
                      catch: (error) => error,
                  })
                : env
            const differs = (names: string[]) =>
                names.some((name) => (saved[name] ?? '') !== (env[name] ?? ''))
            const credentialKind =
                yield* params.memexServicesCredentials.readCredentialKind()
            return {
                editable,
                startedAt: STARTED_AT,
                openRouter: {
                    configured: !!saved.OPENROUTER_API_KEY?.trim(),
                    restartRequired: differs(OPENROUTER_VARIABLES),
                },
                memexServices: {
                    connected: credentialKind !== null,
                },
                signIn: {
                    clientIds: Object.fromEntries(
                        SIGN_UP_PROVIDERS.flatMap((provider) => {
                            const clientId =
                                saved[
                                    `${providerPrefix(provider)}CLIENT_ID`
                                ]?.trim()
                            return clientId ? [[provider, clientId]] : []
                        }),
                    ),
                    restartRequired: differs(SIGN_IN_VARIABLES),
                },
            }
        })

    return {
        read,

        save(input: unknown): Effect.Effect<InstanceFeatureSettings, unknown> {
            return Effect.gen(function* () {
                if (!storage.canWriteEnvironment) {
                    return yield* Effect.fail(
                        new RequestBodyError(
                            'This deployment manages its own configuration.',
                            409,
                        ),
                    )
                }
                const parsed = featureUpdateSchema.safeParse(input)
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RequestBodyError(
                            'The instance settings are invalid.',
                            400,
                        ),
                    )
                }
                const update = parsed.data
                if (update.setting === 'openRouter') {
                    if (update.apiKey) {
                        yield* assertOpenRouterKey(update.apiKey)
                    }
                    const values = buildFeatureEnvironment({
                        socialProviderMode: 'disabled',
                        openRouterApiKey: update.apiKey,
                    })
                    yield* Effect.tryPromise({
                        try: () =>
                            storage.updateEnvironment(
                                pick(values, (name) =>
                                    OPENROUTER_VARIABLES.includes(name),
                                ),
                            ),
                        catch: (error) => error,
                    })
                    return yield* read()
                }

                const { provider, clientId, clientSecret } = update
                if (Boolean(clientId) !== Boolean(clientSecret)) {
                    return yield* Effect.fail(
                        new RequestBodyError(
                            `${PROVIDER_NAMES[provider]} sign-up requires a client ID and a client secret.`,
                            400,
                        ),
                    )
                }
                if (clientId) {
                    yield* Effect.try({
                        try: () =>
                            providerVerification.assertVerified(
                                provider,
                                clientId,
                                clientSecret,
                            ),
                        catch: (error) => error,
                    })
                }
                const values = buildFeatureEnvironment({
                    socialProviderMode: 'disabled',
                    [`${provider}ClientId`]: clientId,
                    [`${provider}ClientSecret`]: clientSecret,
                })
                const saved = yield* Effect.tryPromise({
                    try: () => storage.readEnvironment(),
                    catch: (error) => error,
                })
                const others = (saved[PROVIDER_LIST] ?? '')
                    .split(',')
                    .map((name) => name.trim())
                    .filter((name) => name && name !== provider)
                yield* Effect.tryPromise({
                    try: () =>
                        storage.updateEnvironment({
                            ...pick(values, (name) =>
                                name.startsWith(providerPrefix(provider)),
                            ),
                            [PROVIDER_LIST]: [
                                ...others,
                                ...(clientId ? [provider] : []),
                            ].join(','),
                        }),
                    catch: (error) => error,
                })
                return yield* read()
            })
        },

        restart(): Effect.Effect<{ restarting: true }, unknown> {
            return Effect.gen(function* () {
                if (!storage.canWriteEnvironment) {
                    return yield* Effect.fail(
                        new RequestBodyError(
                            'This deployment manages its own configuration.',
                            409,
                        ),
                    )
                }
                yield* Effect.tryPromise({
                    try: () => restartService.restart(),
                    catch: (error) => error,
                }).pipe(
                    Effect.catch((error) =>
                        Effect.gen(function* () {
                            const managedBySystemd = yield* Effect.tryPromise({
                                try: () => restartService.managedBySystemd(),
                                catch: (readError) => readError,
                            })
                            return yield* Effect.fail(
                                new InstanceRestartError(managedBySystemd, {
                                    cause: error,
                                }),
                            )
                        }),
                    ),
                )
                return { restarting: true as const }
            })
        },
    }
}
