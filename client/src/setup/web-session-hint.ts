import type { MemexAuthSession } from '@/features/auth/services/memex-auth-payload'
import { getMemexWebRuntimeConfig, getApiUrl } from './api-url'
import { getMemexInstanceAuthStorageKey } from '@app/common/features/self-hosting/runtime-config-global'

/** The localStorage / extension storage key that holds the signed-in session. */
export function getAuthSessionStorageKey(apiUrl: string): string {
    const config = getMemexWebRuntimeConfig()
    if (config?.authStorageKey) return config.authStorageKey
    if (
        config &&
        typeof location !== 'undefined' &&
        location.protocol === 'file:'
    ) {
        // Offline mobile dashboards share a file origin across servers.
        return getMemexInstanceAuthStorageKey(config)
    }
    const instanceId = config?.instanceId
    if (instanceId) {
        return `memex-auth:${instanceId}`
    }
    const hostLabel = new URL(apiUrl.trim()).hostname.split('.')[0]
    return `memex-${hostLabel}-auth-token`
}

/** Synchronous session hint for routing before the auth client starts. */
export function hasStoredWebSessionHint(): boolean {
    const storageKey = getAuthSessionStorageKey(getApiUrl())
    try {
        return window.localStorage.getItem(storageKey) != null
    } catch {
        // An unavailable storage area cannot provide a boot hint.
        return false
    }
}

/** Reads credentials for speculative requests before session validation. */
export function readStoredWebSessionHint(): {
    accessToken: string
    expiresAt: number
    userId: string
} | null {
    const storageKey = getAuthSessionStorageKey(getApiUrl())
    try {
        const value = window.localStorage.getItem(storageKey)
        if (value == null) {
            return null
        }
        const session: Partial<MemexAuthSession> | null = JSON.parse(value)
        if (
            typeof session?.access_token !== 'string' ||
            !session.access_token ||
            typeof session.refresh_token !== 'string' ||
            !session.refresh_token ||
            typeof session.expires_at !== 'number' ||
            !Number.isSafeInteger(session.expires_at) ||
            typeof session.user?.id !== 'string' ||
            !session.user.id
        ) {
            return null
        }
        return {
            accessToken: session.access_token,
            expiresAt: session.expires_at * 1000,
            userId: session.user.id,
        }
    } catch {
        // The session client reports stored session errors during initialization.
        return null
    }
}
