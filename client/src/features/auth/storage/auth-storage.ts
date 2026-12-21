import type { TwitterClaimDashboardNotice } from '../utils/twitter-claim-mismatch-notice'

export type BrowserKeyValueStorage = Pick<
    Storage,
    'getItem' | 'setItem' | 'removeItem'
>

export type StoredXSyncConnectProviderToken = {
    providerToken: string
    providerRefreshToken?: string | null
    expiresAt: number
}

interface PendingXSyncConnect {
    id: string
    expiresAt: number
}

const APPROVED_INSTANCE_STORAGE_KEY = 'memex-approved-instance'
const TWITTER_CLAIM_DASHBOARD_NOTICE_STORAGE_KEY =
    'memex-twitter-claim-dashboard-notice'
const X_SYNC_CONNECT_PROVIDER_TOKEN_STORAGE_KEY =
    'memex-x-sync-connect-provider-token'
const X_SYNC_CONNECT_REQUEST_STORAGE_KEY = 'memex-x-sync-connect-request'

export interface AuthStorageDeps {
    sessionStorage: BrowserKeyValueStorage | null
    localStorage: BrowserKeyValueStorage | null
}

export class AuthStorage {
    constructor(private readonly deps: AuthStorageDeps) {}

    getApprovedInstance(): string | null {
        return (
            this.deps.localStorage?.getItem(APPROVED_INSTANCE_STORAGE_KEY) ??
            null
        )
    }

    setApprovedInstance(value: string): void {
        this.deps.localStorage?.setItem(APPROVED_INSTANCE_STORAGE_KEY, value)
    }

    clearApprovedInstance(): void {
        this.deps.localStorage?.removeItem(APPROVED_INSTANCE_STORAGE_KEY)
    }

    storeTwitterClaimDashboardNotice(
        notice: TwitterClaimDashboardNotice,
    ): void {
        this.deps.sessionStorage?.setItem(
            TWITTER_CLAIM_DASHBOARD_NOTICE_STORAGE_KEY,
            JSON.stringify(notice),
        )
    }

    consumeTwitterClaimDashboardNotice(): unknown {
        const rawValue =
            this.deps.sessionStorage?.getItem(
                TWITTER_CLAIM_DASHBOARD_NOTICE_STORAGE_KEY,
            ) ?? null
        if (rawValue == null) {
            return null
        }
        this.deps.sessionStorage?.removeItem(
            TWITTER_CLAIM_DASHBOARD_NOTICE_STORAGE_KEY,
        )
        try {
            return JSON.parse(rawValue)
        } catch {
            return null
        }
    }

    get isSessionStorageAvailable(): boolean {
        return this.deps.sessionStorage !== null
    }

    storePendingXSyncConnect(pending: PendingXSyncConnect): void {
        this.deps.sessionStorage?.setItem(
            X_SYNC_CONNECT_REQUEST_STORAGE_KEY,
            JSON.stringify(pending),
        )
    }

    getPendingXSyncConnect(): PendingXSyncConnect | null {
        const rawValue = this.deps.sessionStorage?.getItem(
            X_SYNC_CONNECT_REQUEST_STORAGE_KEY,
        )
        if (!rawValue) return null
        const pending = JSON.parse(rawValue) as {
            id?: unknown
            expiresAt?: unknown
        } | null
        if (
            typeof pending?.id !== 'string' ||
            typeof pending.expiresAt !== 'number'
        ) {
            return null
        }
        return { id: pending.id, expiresAt: pending.expiresAt }
    }

    clearPendingXSyncConnect(): void {
        this.deps.sessionStorage?.removeItem(X_SYNC_CONNECT_REQUEST_STORAGE_KEY)
    }

    storeXSyncConnectProviderToken(
        value: StoredXSyncConnectProviderToken,
    ): void {
        this.deps.sessionStorage?.setItem(
            X_SYNC_CONNECT_PROVIDER_TOKEN_STORAGE_KEY,
            JSON.stringify(value),
        )
    }

    consumeXSyncConnectProviderToken(): StoredXSyncConnectProviderToken | null {
        const rawValue = this.deps.sessionStorage?.getItem(
            X_SYNC_CONNECT_PROVIDER_TOKEN_STORAGE_KEY,
        )
        if (!rawValue) {
            return null
        }
        this.deps.sessionStorage?.removeItem(
            X_SYNC_CONNECT_PROVIDER_TOKEN_STORAGE_KEY,
        )
        try {
            const value = JSON.parse(
                rawValue,
            ) as Partial<StoredXSyncConnectProviderToken>
            return typeof value.providerToken === 'string' &&
                typeof value.expiresAt === 'number'
                ? {
                      providerToken: value.providerToken,
                      providerRefreshToken:
                          typeof value.providerRefreshToken === 'string'
                              ? value.providerRefreshToken
                              : null,
                      expiresAt: value.expiresAt,
                  }
                : null
        } catch {
            return null
        }
    }
}
