import { randomBytes } from 'node:crypto'
import { github, google, twitter } from 'better-auth/social-providers'
import { authError, authJson } from './session-wire.mjs'

const providers = { github, google, twitter }
const ttlMs = 5 * 60 * 1000
const callbackPath = '/api/v1/auth/callback'

export function createSetupProviderVerification(publicOrigin) {
    const attempts = new Map()
    const redirectURI = new URL(callbackPath, publicOrigin).href

    return {
        async start(input) {
            for (const [id, attempt] of attempts) {
                if (attempt.expires <= Date.now()) attempts.delete(id)
            }
            const { provider, clientId, clientSecret } = input
            if (
                typeof provider !== 'string' ||
                !Object.hasOwn(providers, provider) ||
                typeof clientId !== 'string' ||
                !clientId ||
                clientId.length > 1024 ||
                typeof clientSecret !== 'string' ||
                !clientSecret ||
                clientSecret.length > 1024
            ) {
                return authError(
                    400,
                    'invalid_credentials',
                    'Enter a client ID and secret.',
                )
            }
            if (attempts.size >= 24) {
                return authError(
                    429,
                    'too_many_checks',
                    'Wait for an earlier credential check to expire.',
                )
            }

            const adapter = providers[provider]({
                clientId,
                clientSecret,
                redirectURI,
            })
            const id = randomBytes(32).toString('base64url')
            const codeVerifier = randomBytes(32).toString('base64url')
            const url = await adapter.createAuthorizationURL({
                state: id,
                codeVerifier,
                redirectURI,
            })
            attempts.set(id, {
                adapter,
                codeVerifier,
                expires: Date.now() + ttlMs,
                status: 'pending',
            })
            return authJson({ id, url: String(url) })
        },
        status(id) {
            const attempt = attempts.get(id)
            if (!attempt || attempt.expires <= Date.now()) {
                attempts.delete(id)
                return authJson({ status: 'failed' })
            }
            return authJson({ status: attempt.status })
        },
        async handleCallback(request) {
            const url = new URL(request.url)
            if (url.pathname !== callbackPath || request.method !== 'GET')
                return null
            const id = url.searchParams.get('state')
            const attempt = attempts.get(id)
            if (!attempt) return null
            if (attempt.expires <= Date.now() || attempt.status !== 'pending') {
                return new Response(
                    'This credential check is no longer active.',
                    { status: 410 },
                )
            }

            const { adapter, codeVerifier } = attempt
            attempt.status = 'checking'
            delete attempt.adapter
            delete attempt.codeVerifier
            const code = url.searchParams.get('code')
            let verified = false
            if (code && !url.searchParams.has('error')) {
                try {
                    const tokens = await adapter.validateAuthorizationCode({
                        code,
                        codeVerifier,
                        redirectURI,
                    })
                    verified = Boolean(tokens.accessToken)
                } catch {
                    // Provider failures can contain secrets. Report only the outcome.
                }
            }
            attempt.status = verified ? 'verified' : 'failed'
            return new Response(
                verified
                    ? 'Credentials verified. Return to Memex setup.'
                    : 'Verification failed. Return to Memex setup to check the credentials.',
                { status: verified ? 200 : 400 },
            )
        },
    }
}
