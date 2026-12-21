/** The prefix of each key that the web app's storage area keeps in the page's localStorage. */
export const WEB_STORAGE_AREA_KEY_PREFIX = 'memex-ext-'

export class WebChromeLocalStorageAdapter {
    constructor(
        private readonly storage: Pick<
            Storage,
            'getItem' | 'setItem' | 'removeItem'
        >,
        private readonly prefix = WEB_STORAGE_AREA_KEY_PREFIX,
    ) {}

    async get(
        keys?: string | string[] | Record<string, unknown> | null,
    ): Promise<Record<string, unknown>> {
        if (keys == null) {
            return {}
        }

        const result: Record<string, unknown> = {}
        const keyList = Array.isArray(keys)
            ? keys
            : typeof keys === 'string'
              ? [keys]
              : Object.keys(keys)
        for (const key of keyList) {
            const value = this.storage.getItem(`${this.prefix}${key}`)
            result[key] = value ? JSON.parse(value) : null
        }
        return result
    }

    async set(values: Record<string, unknown>): Promise<void> {
        for (const [key, value] of Object.entries(values)) {
            this.storage.setItem(`${this.prefix}${key}`, JSON.stringify(value))
        }
    }

    async remove(keys: string | string[]): Promise<void> {
        const keyList = Array.isArray(keys) ? keys : [keys]
        for (const key of keyList) {
            this.storage.removeItem(`${this.prefix}${key}`)
        }
    }
}
