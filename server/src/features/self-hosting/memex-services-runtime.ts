import { createHash, randomBytes } from 'node:crypto'
import { Effect } from 'effect'
import { z } from 'zod'
import {
    buildConnectInstanceUrl,
    type MemexServicesAccount,
    type MemexServicesCredential,
} from '@app/common/features/memex-services/contracts'
import type { InstanceMemexServices } from '@app/common/features/self-hosting/feature-settings'
import { captureBackendSentryException } from '../../runtime/core/process-error-handler'
import { MemexServicesError } from '../memex-services/errors'
import { createMemexServicesClient } from '../memex-services/services/create-memex-services-client'
import type { MemexServicesClient } from '../memex-services/services/memex-services-client'
import type { MemexServicesCredentialLogic } from '../memex-services/logic/memex-services-credential-logic'
import type { SelfHostedServerConfig } from './config'
import { RequestBodyError } from './http'

const REQUEST_TIMEOUT_MS = 15_000
const apiKeySchema = z.object({ apiKey: z.string().trim().min(1).max(512) })

// Connects this instance to the memex.garden account of an admin, with a
// token or an account API key. For a token, the instance makes it and the
// admin approves its digest on memex.garden, so the token itself never passes
// through a browser.
export function createMemexServicesRuntime(params: {
    discovery: SelfHostedServerConfig['discovery']
    memexServicesOrigin: string
    credentials: Pick<
        MemexServicesCredentialLogic,
        'readCredential' | 'saveCredential' | 'removeCredential'
    >
}) {
    const { discovery, memexServicesOrigin, credentials } = params
    let requestedToken: string | null = null

    /** Resolves to null when memex.garden does not know the credential. */
    const ask = <T>(
        credential: MemexServicesCredential,
        run: (
            client: MemexServicesClient,
            signal: AbortSignal,
        ) => Effect.Effect<T, unknown>,
    ): Effect.Effect<T | null, RequestBodyError> =>
        Effect.suspend(() =>
            run(
                createMemexServicesClient(credential, memexServicesOrigin),
                AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            ),
        ).pipe(
            Effect.catch((error) => {
                if (
                    error instanceof MemexServicesError &&
                    error.errorCode === 'MEMEX_SERVICES_NOT_CONNECTED'
                ) {
                    return Effect.succeed(null)
                }
                void captureBackendSentryException(error, {
                    context: 'self-hosting:memex-services',
                })
                return Effect.fail(
                    new RequestBodyError(
                        'Memex could not reach memex.garden. Try again.',
                        502,
                    ),
                )
            }),
        )

    const describe = (
        account: MemexServicesAccount | null,
        credential: MemexServicesCredential | null,
    ): InstanceMemexServices => ({
        balanceMicros: account?.balanceMicros ?? null,
        kind: account && credential ? credential.kind : null,
    })

    const getAccount = (credential: MemexServicesCredential) =>
        ask(credential, (client, signal) => client.getAccount(signal))

    return {
        read(): Effect.Effect<InstanceMemexServices, unknown> {
            return Effect.gen(function* () {
                const credential = yield* credentials.readCredential()
                const account = credential
                    ? yield* getAccount(credential)
                    : null
                return describe(account, credential)
            })
        },

        requestConnection(): { connectUrl: string } {
            requestedToken = randomBytes(32).toString('base64url')
            return {
                connectUrl: buildConnectInstanceUrl(memexServicesOrigin, {
                    instanceId: discovery.instanceId,
                    instanceOrigin: discovery.publicOrigin,
                    tokenDigest: createHash('sha256')
                        .update(requestedToken)
                        .digest('hex'),
                }),
            }
        },

        /** Keeps the token once an admin has approved it on memex.garden. */
        confirmConnection(): Effect.Effect<InstanceMemexServices, unknown> {
            return Effect.gen(function* () {
                const token = requestedToken
                if (!token) {
                    return yield* Effect.fail(
                        new RequestBodyError(
                            'This sign-in has ended. Start it again.',
                            409,
                        ),
                    )
                }
                const credential: MemexServicesCredential = {
                    kind: 'instance-token',
                    value: token,
                }
                const account = yield* getAccount(credential)
                // A newer request replaces the token while this one waits.
                if (account && requestedToken === token) {
                    yield* credentials.saveCredential(credential)
                    requestedToken = null
                    return describe(account, credential)
                }
                return describe(null, null)
            })
        },

        /** Keeps an account API key once memex.garden accepts it. */
        saveApiKey(
            input: unknown,
        ): Effect.Effect<InstanceMemexServices, unknown> {
            return Effect.gen(function* () {
                const parsed = apiKeySchema.safeParse(input)
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RequestBodyError(
                            'Enter a memex.garden API key.',
                            400,
                        ),
                    )
                }
                const credential: MemexServicesCredential = {
                    kind: 'api-key',
                    value: parsed.data.apiKey,
                }
                const account = yield* getAccount(credential)
                if (!account) {
                    return yield* Effect.fail(
                        new RequestBodyError(
                            'memex.garden does not accept this API key.',
                            400,
                        ),
                    )
                }
                yield* credentials.saveCredential(credential)
                return describe(account, credential)
            })
        },

        disconnect(): Effect.Effect<InstanceMemexServices, unknown> {
            return Effect.gen(function* () {
                const credential = yield* credentials.readCredential()
                if (credential) {
                    yield* ask(credential, (client, signal) =>
                        client.disconnect(signal),
                    )
                    yield* credentials.removeCredential()
                }
                return describe(null, null)
            })
        },
    }
}
