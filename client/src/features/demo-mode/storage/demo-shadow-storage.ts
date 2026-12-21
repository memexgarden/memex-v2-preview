import type { DemoShadowStorageInterface } from './types'

export class DemoShadowStorage implements DemoShadowStorageInterface {
    getItem(key: string): string | null {
        if (typeof window === 'undefined') {
            return null
        }

        return window.sessionStorage.getItem(key)
    }

    setItem(key: string, value: string): void {
        if (typeof window === 'undefined') {
            return
        }

        window.sessionStorage.setItem(key, value)
    }

    removeItem(key: string): void {
        if (typeof window === 'undefined') {
            return
        }

        window.sessionStorage.removeItem(key)
    }
}

export class InMemoryDemoStorage implements DemoShadowStorageInterface {
    private readonly items = new Map<string, string>()
    getItem(key: string) {
        return this.items.get(key) ?? null
    }
    setItem(key: string, value: string) {
        this.items.set(key, value)
    }
    removeItem(key: string) {
        this.items.delete(key)
    }
}
