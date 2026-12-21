import type {
    AuthUser,
    OAuthProviderId,
} from '@app/common/features/auth/services/types'
import type { MemexAuthUser } from '../types'

export { toAuthSessionPayload } from '@app/common/features/auth'

export function normalizeOAuthProviderId(
    providerId: unknown,
): OAuthProviderId | null {
    if (providerId === 'custom:memex-chatgpt') return 'chatgpt'
    if (providerId === 'custom:memex-claude') return 'claude'
    if (providerId === 'custom:memex-grok') return 'grok'
    if (providerId === 'x') return 'twitter'

    return providerId === 'apple' ||
        providerId === 'google' ||
        providerId === 'twitter' ||
        providerId === 'facebook' ||
        providerId === 'github'
        ? providerId
        : null
}

export type { MemexAuthSession, MemexAuthTokens, MemexAuthUser } from '../types'

export function toAuthUser(user: MemexAuthUser | null): AuthUser | null {
    if (!user) {
        return null
    }

    const metadata = user.user_metadata ?? {}
    return {
        uid: user.id,
        isAnonymous: !!user.is_anonymous,
        providerId: normalizeOAuthProviderId(user.app_metadata?.provider),
        email: user.email ?? null,
        displayName:
            metadata.full_name ??
            metadata.name ??
            metadata.display_name ??
            null,
        photoURL: metadata.avatar_url ?? metadata.picture ?? null,
        created_at: user.created_at ?? null,
    }
}
