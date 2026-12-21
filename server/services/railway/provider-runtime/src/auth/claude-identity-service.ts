import type { ClaudeIdentity, ClaudeIdentityServiceInterface } from './types'

const PROFILE_URL = 'https://api.anthropic.com/api/oauth/profile'

export class ClaudeIdentityService implements ClaudeIdentityServiceInterface {
    async verifyFreshLogin(credential: string): Promise<ClaudeIdentity> {
        // The credential bundle comes from an empty, isolated home populated by
        // the official Claude CLI during the login ceremony we just started.
        const bundle = JSON.parse(credential)
        const file = bundle.files?.find(
            (entry: { path: string }) => entry.path === '.credentials.json',
        )
        if (!file) throw new Error('Claude login did not produce credentials')

        const credentials = JSON.parse(
            Buffer.from(file.content, 'base64').toString(),
        )
        const oauth = credentials.claudeAiOauth
        if (
            typeof oauth?.accessToken !== 'string' ||
            !oauth.accessToken ||
            typeof oauth.expiresAt !== 'number' ||
            oauth.expiresAt <= Date.now() ||
            !Array.isArray(oauth.scopes) ||
            !oauth.scopes.includes('user:profile')
        ) {
            throw new Error('Claude login credentials cannot prove identity')
        }

        const response = await fetch(PROFILE_URL, {
            headers: {
                Authorization: `Bearer ${oauth.accessToken}`,
                'Content-Type': 'application/json',
                'Cache-Control': 'no-cache',
            },
            signal: AbortSignal.timeout(10_000),
            redirect: 'error',
        })
        if (!response.ok)
            throw new Error('Claude account identity could not be verified')

        const profile = (await response.json()) as {
            account?: {
                uuid?: unknown
                email?: unknown
                display_name?: unknown
                full_name?: unknown
            }
        }
        const subject = profile.account?.uuid
        if (
            typeof subject !== 'string' ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
                subject,
            )
        ) {
            throw new Error('Claude account returned an invalid identity')
        }

        const email =
            typeof profile.account?.email === 'string' &&
            profile.account.email.length <= 320
                ? profile.account.email.trim()
                : null
        const name = profile.account?.display_name ?? profile.account?.full_name
        return {
            subject: subject.toLowerCase(),
            email: email || null,
            // The fresh OAuth profile response is authoritative for the email
            // bound to the authenticated Claude account.
            emailVerified: Boolean(email),
            name: typeof name === 'string' && name.length <= 200 ? name : null,
        }
    }
}
