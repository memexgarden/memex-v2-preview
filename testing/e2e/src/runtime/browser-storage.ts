import type { AuthSessionStorageState } from '../drivers/index.js'

export interface BrowserStorageEntry {
    name: string
    value: string
}

export interface BrowserOriginStorageState {
    origin: string
    localStorage: BrowserStorageEntry[]
    sessionStorage?: BrowserStorageEntry[]
}

export interface BrowserStorageState {
    origins: BrowserOriginStorageState[]
}

export function browserStorageForAuthSession(
    origin: string,
    session: AuthSessionStorageState,
): BrowserStorageState {
    return {
        origins: [
            {
                origin: normalizedOrigin(origin),
                localStorage: [{ name: session.key, value: session.value }],
            },
        ],
    }
}

export function buildBrowserStorageInitScript(
    storageState: BrowserStorageState,
): string {
    const storageByOrigin = Object.fromEntries(
        storageState.origins.map((state) => [
            normalizedOrigin(state.origin),
            {
                localStorage: validatedEntries(
                    state.localStorage,
                    'localStorage',
                ),
                sessionStorage: validatedEntries(
                    state.sessionStorage ?? [],
                    'sessionStorage',
                ),
            },
        ]),
    )
    const serialized = JSON.stringify(storageByOrigin).replaceAll(
        '<',
        '\\u003c',
    )

    return `(() => {
    const storageByOrigin = ${serialized};
    const state = storageByOrigin[window.location.origin];
    if (!state) return;
    for (const entry of state.localStorage) window.localStorage.setItem(entry.name, entry.value);
    for (const entry of state.sessionStorage) window.sessionStorage.setItem(entry.name, entry.value);
})();`
}

function validatedEntries(
    entries: BrowserStorageEntry[],
    area: string,
): BrowserStorageEntry[] {
    const names = new Set<string>()
    return entries.map((entry) => {
        if (!entry.name) {
            throw new Error(`${area} entry names must not be empty`)
        }
        if (names.has(entry.name)) {
            throw new Error(`${area} contains duplicate entry ${entry.name}`)
        }
        names.add(entry.name)
        return { name: entry.name, value: entry.value }
    })
}

function normalizedOrigin(value: string): string {
    const url = new URL(value)
    if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        (url.pathname !== '/' && url.pathname !== '') ||
        url.search ||
        url.hash
    ) {
        throw new Error('Browser storage origins must be plain HTTP(S) origins')
    }
    return url.origin
}
