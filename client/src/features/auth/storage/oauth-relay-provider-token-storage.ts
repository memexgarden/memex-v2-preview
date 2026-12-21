const STORAGE_KEY_PREFIX = 'memex-oauth-relay-provider-token:'
export class OAuthRelayProviderTokenStorage {
    constructor(private readonly sessionStorage: Storage | null) {}
    set(requestId: string, value: unknown): void {
        this.sessionStorage?.setItem(
            `${STORAGE_KEY_PREFIX}${requestId}`,
            JSON.stringify(value),
        )
    }
    consume(requestId: string): unknown {
        const key = `${STORAGE_KEY_PREFIX}${requestId}`
        const rawValue = this.sessionStorage?.getItem(key) ?? null
        if (rawValue == null) {
            return null
        }
        this.sessionStorage?.removeItem(key)
        try {
            return JSON.parse(rawValue)
        } catch {
            return null
        }
    }
}
export function getOAuthRelayProviderTokenStorage(
    storage?: Storage | null,
): OAuthRelayProviderTokenStorage | null {
    if (storage === null) {
        return null
    }
    if (storage != null) {
        return new OAuthRelayProviderTokenStorage(storage)
    }
    if (typeof window === 'undefined') {
        return null
    }
    try {
        return new OAuthRelayProviderTokenStorage(window.sessionStorage)
    } catch {
        return null
    }
}
export function getOAuthRelayProviderTokenStorageForWindow(
    windowObject: Window,
): OAuthRelayProviderTokenStorage | null {
    try {
        return new OAuthRelayProviderTokenStorage(windowObject.sessionStorage)
    } catch {
        return null
    }
}
