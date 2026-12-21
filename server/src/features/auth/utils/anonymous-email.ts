import type { User } from '@supabase/supabase-js'
import { isAnonymousAuthUser } from '../../../utils/anonymous-auth-user'

export { isAnonymousAuthUser } from '../../../utils/anonymous-auth-user'

const INTERNAL_EMAIL_DOMAIN = 'memex.garden'
const AGENT_IDENTITY_PROVIDERS = new Set([
    'custom:memex-chatgpt',
    'custom:memex-claude',
    'custom:memex-grok',
])

export function buildAnonymousUserEmail(userId: string): string {
    const safeUserId =
        userId
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'user'

    return `anonymous-${safeUserId}@${INTERNAL_EMAIL_DOMAIN}`
}

export function buildAgentUserEmail(userId: string): string {
    const safeUserId =
        userId
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'user'

    return `agent-${safeUserId}@${INTERNAL_EMAIL_DOMAIN}`
}

function isAgentIdentityUser(user: User): boolean {
    return (
        user.identities?.some((identity) =>
            AGENT_IDENTITY_PROVIDERS.has(identity.provider),
        ) === true
    )
}

export function resolveAuthUserEmailForProfile(user: User): string {
    const email = user.email?.trim()
    if (email) {
        return email
    }

    // Contact data comes from the server-created provider identity, never from
    // mutable user_metadata. It does not become a recovery or login email.
    const agentIdentity = user.identities?.find((identity) =>
        AGENT_IDENTITY_PROVIDERS.has(identity.provider),
    )
    const contactEmail =
        agentIdentity?.identity_data?.custom_claims?.contact_email
    if (typeof contactEmail === 'string' && contactEmail.trim()) {
        return contactEmail.trim()
    }

    if (isAgentIdentityUser(user)) {
        return buildAgentUserEmail(user.id)
    }

    if (isAnonymousAuthUser(user)) {
        return buildAnonymousUserEmail(user.id)
    }

    throw new Error(`Auth user ${user.id} is missing email`)
}
