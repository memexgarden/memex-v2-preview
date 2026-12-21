import { createHash } from 'node:crypto'
import { Effect } from 'effect'
import { z } from 'zod'
import type { InstanceSignInProvider } from '@app/common/features/self-hosting/feature-settings'
import { RequestBodyError } from './http'
import type { createInstanceAuthAdminService } from './instance-auth-service'

export const SIGN_UP_PROVIDERS = [
    'google',
    'github',
    'twitter',
] as const satisfies InstanceSignInProvider[]
export const PROVIDER_NAMES: Record<InstanceSignInProvider, string> = {
    google: 'Google',
    github: 'GitHub',
    twitter: 'X',
}
const VERIFICATION_TTL_MS = 5 * 60 * 1000

const providerVerificationSchema = z.object({
    provider: z.enum(SIGN_UP_PROVIDERS),
    clientId: z.string().trim().min(1).max(1024),
    clientSecret: z.string().trim().min(1).max(1024),
})

function credentialsDigest(clientId: string, clientSecret: string): string {
    return createHash('sha256')
        .update(JSON.stringify([clientId, clientSecret]))
        .digest('hex')
}

// Checks provider credentials with a real sign-in, and remembers which ones
// passed. First-run setup and the admin settings save only those.
export function createProviderVerification(
    authAdmin: Pick<
        ReturnType<typeof createInstanceAuthAdminService>,
        'startProviderVerification' | 'providerVerificationStatus'
    >,
) {
    const attempts = new Map<
        string,
        { provider: InstanceSignInProvider; digest: string; expires: number }
    >()
    const verified = new Map<InstanceSignInProvider, string>()

    return {
        start(
            input: unknown,
        ): Effect.Effect<{ id: string; url: string }, unknown> {
            return Effect.gen(function* () {
                const parsed = providerVerificationSchema.safeParse(input)
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RequestBodyError(
                            'Enter a provider client ID and client secret.',
                            400,
                        ),
                    )
                }
                for (const [id, attempt] of attempts) {
                    if (attempt.expires <= Date.now()) attempts.delete(id)
                }
                const { provider, clientId, clientSecret } = parsed.data
                const result = yield* Effect.tryPromise({
                    try: () =>
                        authAdmin.startProviderVerification({
                            provider,
                            clientId,
                            clientSecret,
                        }),
                    catch: (error) => error,
                })
                attempts.set(result.id, {
                    provider,
                    digest: credentialsDigest(clientId, clientSecret),
                    expires: Date.now() + VERIFICATION_TTL_MS,
                })
                return result
            })
        },

        status(
            id: string | null,
        ): Effect.Effect<
            { status: 'pending' | 'checking' | 'verified' | 'failed' },
            unknown
        > {
            return Effect.gen(function* () {
                const attempt = id ? attempts.get(id) : undefined
                if (!id || !attempt || attempt.expires <= Date.now()) {
                    if (id) attempts.delete(id)
                    return { status: 'failed' as const }
                }
                const result = yield* Effect.tryPromise({
                    try: () => authAdmin.providerVerificationStatus(id),
                    catch: (error) => error,
                })
                if (result.status === 'verified') {
                    verified.set(attempt.provider, attempt.digest)
                } else if (result.status === 'failed') {
                    attempts.delete(id)
                }
                return result
            })
        },

        assertVerified(
            provider: InstanceSignInProvider,
            clientId: string,
            clientSecret: string,
        ): void {
            if (
                verified.get(provider) !==
                credentialsDigest(clientId, clientSecret)
            ) {
                throw new RequestBodyError(
                    `Verify the ${PROVIDER_NAMES[provider]} sign-up credentials before continuing.`,
                    400,
                )
            }
        },

        clear(): void {
            attempts.clear()
            verified.clear()
        },
    }
}

export type ProviderVerification = ReturnType<typeof createProviderVerification>
