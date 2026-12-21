import type { WebsiteSessionStorage } from '../storage'
import type { WebsiteSessionBackgroundRemoteInterface } from './types'

export interface WebsiteSessionBackgroundDeps {
    storage: WebsiteSessionStorage
    now: () => number
}

export class WebsiteSessionBackground implements WebsiteSessionBackgroundRemoteInterface {
    constructor(private readonly deps: WebsiteSessionBackgroundDeps) {}

    getDashboardAuthRedirectPendingAt(): number | null {
        const pendingAt = this.deps.storage.getDashboardAuthRedirectPendingAt()
        return pendingAt != null ? Number(pendingAt) : null
    }

    markDashboardAuthRedirectPending(): void {
        this.deps.storage.setDashboardAuthRedirectPendingAt(
            this.deps.now().toString(),
        )
    }

    clearDashboardAuthRedirectPending(): void {
        this.deps.storage.clearDashboardAuthRedirectPendingAt()
    }
}
