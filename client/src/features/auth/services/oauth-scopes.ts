import { X_SYNC_OAUTH_SCOPES } from '@app/common/features/x-sync/types'
import type { OAuthProviderId } from '@app/common/features/auth/services/types'

export const GOOGLE_YOUTUBE_READONLY_SCOPE =
    'https://www.googleapis.com/auth/youtube.readonly'

const GOOGLE_SIGN_IN_SCOPES = ['openid', 'email', 'profile']

export function getOAuthScopesForProvider(
    providerId: OAuthProviderId,
): string | undefined {
    if (providerId !== 'google') {
        return undefined
    }

    return GOOGLE_SIGN_IN_SCOPES.join(' ')
}

export function getYoutubeImportOAuthScopes(): string {
    return [...GOOGLE_SIGN_IN_SCOPES, GOOGLE_YOUTUBE_READONLY_SCOPE].join(' ')
}

export function getXSyncOAuthScopes(): string {
    return X_SYNC_OAUTH_SCOPES
}
