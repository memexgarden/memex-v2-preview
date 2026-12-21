import type { SelfServeMigrationStatus } from '@app/common/features/user-data-migration/types'

export const V1_MIGRATION_STARTED_STORAGE_KEY = 'memex:v1-migration-started'

function canUseMigrationLocalStorage(): boolean {
    if (typeof window === 'undefined') {
        return false
    }
    return (
        window.location.hostname === 'memex.garden' ||
        window.location.hostname === 'www.memex.garden' ||
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1'
    )
}

export function markV1MigrationStarted(status: SelfServeMigrationStatus): void {
    if (!canUseMigrationLocalStorage()) {
        return
    }
    try {
        window.localStorage.setItem(
            V1_MIGRATION_STARTED_STORAGE_KEY,
            JSON.stringify({
                runId: status.runId,
                queuedAt: status.queuedAt,
            }),
        )
    } catch {
        // Storage can be unavailable in hardened/private browser contexts.
    }
}

export function clearV1MigrationStarted(): void {
    if (!canUseMigrationLocalStorage()) {
        return
    }
    try {
        window.localStorage.removeItem(V1_MIGRATION_STARTED_STORAGE_KEY)
    } catch {
        // A successful server dismissal remains authoritative.
    }
}
