const STORAGE_KEY = 'memex-obsidian-pending-sign-in'

interface PendingObsidianSignIn {
    id: string
    expiresAt: number
}

export interface ObsidianPendingSignInStorageInterface {
    save(pending: PendingObsidianSignIn): void
    load(): PendingObsidianSignIn | null
    clear(): void
}

export class ObsidianPendingSignInStorage implements ObsidianPendingSignInStorageInterface {
    constructor(private readonly storage: Storage) {}

    save(pending: PendingObsidianSignIn): void {
        this.storage.setItem(STORAGE_KEY, JSON.stringify(pending))
    }

    load(): PendingObsidianSignIn | null {
        const value = this.storage.getItem(STORAGE_KEY)
        const pending = (value === null ? null : JSON.parse(value)) as {
            id?: unknown
            expiresAt?: unknown
        } | null
        if (
            pending == null ||
            typeof pending.id !== 'string' ||
            typeof pending.expiresAt !== 'number'
        ) {
            return null
        }
        return { id: pending.id, expiresAt: pending.expiresAt }
    }

    clear(): void {
        this.storage.removeItem(STORAGE_KEY)
    }
}
