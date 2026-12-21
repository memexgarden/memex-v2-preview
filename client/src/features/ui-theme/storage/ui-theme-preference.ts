export class UIThemePreferenceStorage {
    constructor(private readonly localStorage: Storage) {}

    readLocal(storageKeys: string[]): unknown[] {
        return storageKeys.map((key) => {
            try {
                return this.localStorage.getItem(key)
            } catch {
                return null
            }
        })
    }

    writeLocal(entries: Array<[key: string, value: string]>): void {
        for (const [key, value] of entries) {
            this.localStorage.setItem(key, value)
        }
    }
}

export function getUIThemePreferenceStorage(): UIThemePreferenceStorage | null {
    if (typeof window === 'undefined') {
        return null
    }

    try {
        return new UIThemePreferenceStorage(window.localStorage)
    } catch {
        return null
    }
}
