import { Logic } from '@app/common/features/core/logic/logic'
import type { ObsidianSignInIdServiceInterface } from '@/features/obsidian/services/types'
import type { ObsidianPendingSignInStorageInterface } from './storage/obsidian-pending-sign-in-storage'

// As long as the native app keeps its pending sign-in.
const PENDING_SIGN_IN_TTL_MS = 10 * 60 * 1000

export interface ObsidianPendingSignInInterface {
    start(): string
    take(id: string | null): boolean
}

interface ObsidianPendingSignInDeps {
    storage: ObsidianPendingSignInStorageInterface
    signInIds: ObsidianSignInIdServiceInterface
}

export class ObsidianPendingSignInLogic
    extends Logic<ObsidianPendingSignInDeps, Record<string, never>>
    implements ObsidianPendingSignInInterface
{
    constructor(deps: ObsidianPendingSignInDeps) {
        super({ deps, initialState: {} })
    }

    start(): string {
        const id = this.deps.signInIds.generate()
        this.deps.storage.save({
            id,
            expiresAt: Date.now() + PENDING_SIGN_IN_TTL_MS,
        })
        return id
    }

    // Only a callback that names the sign-in started by this plugin may install a session.
    take(id: string | null): boolean {
        const pending = this.deps.storage.load()
        if (pending == null) return false

        const expired = pending.expiresAt <= Date.now()
        if (!expired && pending.id !== id) return false
        this.deps.storage.clear()
        return !expired
    }
}
