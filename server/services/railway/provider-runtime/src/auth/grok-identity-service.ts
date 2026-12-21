import type { GrokIdentity, GrokIdentityServiceInterface } from './types'

const PROFILE_URL = 'https://cli-chat-proxy.grok.com/v1/user'
const XAI_ISSUER = 'https://auth.x.ai'

interface GrokCredential {
    key?: unknown
    auth_mode?: unknown
    expires_at?: unknown
    oidc_issuer?: unknown
}

export class GrokIdentityService implements GrokIdentityServiceInterface {
    async verifyFreshLogin(credential: string): Promise<GrokIdentity> {
        // This bundle comes from an empty home populated by the official Grok
        // CLI during the device authorization ceremony Memex just started.
        const bundle = JSON.parse(credential)
        const file = bundle.files?.find((entry: { path: string }) =>
            ['auth.json', '.grok/auth.json'].includes(entry.path),
        )
        if (!file) throw new Error('Grok login did not produce credentials')

        const store = JSON.parse(
            Buffer.from(file.content, 'base64').toString(),
        ) as Record<string, GrokCredential>
        const oauth = Object.entries(store).find(
            ([scope, entry]) =>
                scope.startsWith(`${XAI_ISSUER}::`) &&
                entry?.auth_mode === 'oidc' &&
                entry.oidc_issuer === XAI_ISSUER,
        )?.[1]
        const expiresAt =
            typeof oauth?.expires_at === 'string'
                ? Date.parse(oauth.expires_at)
                : null
        if (
            typeof oauth?.key !== 'string' ||
            oauth.key.length < 32 ||
            (oauth.expires_at != null &&
                (expiresAt == null ||
                    !Number.isFinite(expiresAt) ||
                    expiresAt <= Date.now()))
        ) {
            throw new Error('Grok login credentials cannot prove identity')
        }

        // xAI validates the bearer and returns the account bound to it. This is
        // the identity proof; values stored beside the token are not trusted.
        const response = await fetch(PROFILE_URL, {
            headers: {
                Authorization: `Bearer ${oauth.key}`,
                'X-XAI-Token-Auth': 'xai-grok-cli',
                'Cache-Control': 'no-cache',
            },
            signal: AbortSignal.timeout(10_000),
            redirect: 'error',
        })
        if (!response.ok)
            throw new Error('Grok account identity could not be verified')

        const profile = (await response.json()) as {
            userId?: unknown
            email?: unknown
            firstName?: unknown
            lastName?: unknown
        }
        const subject =
            typeof profile.userId === 'string' ? profile.userId.trim() : ''
        if (
            !subject ||
            subject.length > 256 ||
            subject.split('').some((character) => {
                const code = character.charCodeAt(0)
                return code < 32 || code === 127
            })
        ) {
            throw new Error('Grok account returned an invalid identity')
        }

        const email =
            typeof profile.email === 'string' && profile.email.length <= 320
                ? profile.email.trim()
                : null
        const name = [profile.firstName, profile.lastName]
            .filter(
                (value): value is string =>
                    typeof value === 'string' && value.trim().length > 0,
            )
            .map((value) => value.trim())
            .join(' ')
        return {
            subject,
            email: email || null,
            // The fresh OAuth profile response is authoritative for the email
            // bound to the authenticated Grok account.
            emailVerified: Boolean(email),
            name: name.length > 0 && name.length <= 200 ? name : null,
        }
    }
}
