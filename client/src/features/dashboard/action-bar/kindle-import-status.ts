import type { KindleImportSettings } from '@app/common/features/books/kindle-import'

export interface KindleImportStatusSnapshot {
    isKindleImportConfigured: boolean
    isKindleImportSyncing: boolean
    kindleImportLastSyncAt: string | null
    kindleImportMarketplaceDomain: string | null
    kindleImportSyncsPerDay: number | null
}

export function getKindleImportStatusState(
    settings: KindleImportSettings | null,
    fallback?: { isSyncing?: boolean },
): KindleImportStatusSnapshot {
    return {
        isKindleImportConfigured: settings?.enabled === true,
        isKindleImportSyncing:
            settings?.status === 'running' || fallback?.isSyncing === true,
        kindleImportLastSyncAt: settings?.lastSyncAt ?? null,
        kindleImportMarketplaceDomain: settings?.marketplaceDomain ?? null,
        kindleImportSyncsPerDay: settings?.syncsPerDay ?? null,
    }
}

export function getKindleImportAttention(
    settings: KindleImportSettings | null,
    fallback?: {
        lastError?: string | null
        needsReauth?: boolean
    },
): {
    kind: 'reauth' | 'unreachable'
    message: string
} | null {
    const failureMessage =
        settings?.status === 'error'
            ? (settings.errorMessage ?? fallback?.lastError ?? '')
            : settings
              ? ''
              : (fallback?.lastError ?? '')
    const lowerFailureMessage = failureMessage.toLowerCase()

    const needsReauth =
        (settings?.status === 'error' || !settings
            ? fallback?.needsReauth
            : false) ||
        /\b(reauth|login|logged out|sign in|session|authorized|unauthorized)\b/.test(
            lowerFailureMessage,
        )
    if (needsReauth) {
        return {
            kind: 'reauth',
            message:
                'Kindle sync needs you to sign in to Amazon again before we can continue importing highlights.',
        }
    }

    const cannotReachKindle =
        Boolean(failureMessage) &&
        /\b(fetch|network|timeout|timed out|unreachable|could not be reached|could not be opened|failed to load|tab could not|page)\b/.test(
            lowerFailureMessage,
        )
    if (cannotReachKindle) {
        return {
            kind: 'unreachable',
            message:
                'Kindle sync could not reach the Kindle pages. We will retry on the next schedule, or you can reconnect now.',
        }
    }

    return null
}
