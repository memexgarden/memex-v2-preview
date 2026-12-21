import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import { canonicalMobileBackendOrigin } from '~/utils/backend-origin'

const NATIVE_AUTH_SESSION_STORAGE_KEY = 'memex-mobile-native-auth-session-v1'
const NATIVE_AUTH_SESSION_SCOPED_STORAGE_KEY_PREFIX =
    'memex-mobile-native-auth-session-v2'

export interface NativeAuthSessionAsyncStorage {
    getItem(key: string): Promise<string | null>
    setItem(key: string, value: string): Promise<void>
    removeItem(key: string): Promise<void>
}

export interface NativeAuthSessionStorageInterface {
    getAuthSession(): Promise<AuthSessionPayload | null>
    setAuthSession(session: AuthSessionPayload | null): Promise<void>
}

export interface NativeAuthSessionStorageOptions {
    storageScope: string
}

export function createNativeAuthSessionStorageScope(params: {
    dashboardUrl?: string
    backendOrigin?: string
    usesProductionBackend: boolean
}): string {
    const origin = params.backendOrigin?.trim()
    const storageBackend = origin
        ? canonicalMobileBackendOrigin(origin)
        : 'missing-backend-origin'
    return [
        params.usesProductionBackend ? 'production' : 'development',
        storageBackend,
        params.dashboardUrl?.trim() || 'default-dashboard-url',
    ].join('|')
}

interface StoredNativeAuthSession {
    v: 2
    storageScope: string
    session: AuthSessionPayload
}

function getStorageScopeKey(storageScope: string): string {
    return storageScope
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '_')
        .replace(/^_+|_+$/g, '')
}

function isStoredNativeAuthSession(
    value: unknown,
    storageScope: string,
): value is StoredNativeAuthSession {
    if (!value || typeof value !== 'object') {
        return false
    }

    const candidate = value as Partial<StoredNativeAuthSession>
    return (
        candidate.v === 2 &&
        candidate.storageScope === storageScope &&
        isAuthSessionPayload(candidate.session)
    )
}

function isAuthSessionPayload(value: unknown): value is AuthSessionPayload {
    if (!value || typeof value !== 'object') {
        return false
    }

    const candidate = value as Partial<AuthSessionPayload>
    return (
        typeof candidate.accessToken === 'string' &&
        typeof candidate.refreshToken === 'string' &&
        (candidate.expiresAt == null ||
            typeof candidate.expiresAt === 'number') &&
        (candidate.tokenType == null ||
            typeof candidate.tokenType === 'string') &&
        (candidate.providerToken == null ||
            typeof candidate.providerToken === 'string') &&
        (candidate.providerRefreshToken == null ||
            typeof candidate.providerRefreshToken === 'string')
    )
}

export class NativeAuthSessionStorage implements NativeAuthSessionStorageInterface {
    private readonly storageScope: string
    private readonly scopedStorageKey: string

    constructor(
        private readonly asyncStorage: NativeAuthSessionAsyncStorage,
        options: NativeAuthSessionStorageOptions,
    ) {
        this.storageScope = options.storageScope
        this.scopedStorageKey = `${NATIVE_AUTH_SESSION_SCOPED_STORAGE_KEY_PREFIX}:${getStorageScopeKey(options.storageScope) || 'default'}`
    }

    async getAuthSession(): Promise<AuthSessionPayload | null> {
        const storedValue = await this.asyncStorage.getItem(
            this.scopedStorageKey,
        )

        if (!storedValue) {
            return null
        }

        try {
            const parsed = JSON.parse(storedValue)
            return isStoredNativeAuthSession(parsed, this.storageScope)
                ? parsed.session
                : null
        } catch {
            return null
        }
    }

    async setAuthSession(session: AuthSessionPayload | null): Promise<void> {
        if (!session) {
            await Promise.all([
                this.asyncStorage.removeItem(this.scopedStorageKey),
                this.asyncStorage.removeItem(NATIVE_AUTH_SESSION_STORAGE_KEY),
            ])
            return
        }

        await this.asyncStorage.setItem(
            this.scopedStorageKey,
            JSON.stringify({
                v: 2,
                storageScope: this.storageScope,
                session,
            } satisfies StoredNativeAuthSession),
        )
    }
}
