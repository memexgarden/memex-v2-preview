import type { UserSettings } from '@app/common/features/users/types'
export interface MigrationStartupOptions {
    legacyFirebaseUid?: string
    maxDocsPerStep?: number
    maxStepsPerRun?: number
    lockRetryDelayMs?: number
    skipEmbeddings?: boolean
    runOnlyOnceWithLocalFlag?: boolean
    localDoneFlagKey?: string
}
type MigrationSettingsSnapshot = Pick<
    UserSettings,
    | 'legacyFirebaseUid'
    | 'firestoreMigrationV1'
    | 'firestoreMigrationV1Execution'
>
export function getDeltaMigrationStartupOptionsFromSettings(
    settings?: MigrationSettingsSnapshot | null,
): Pick<MigrationStartupOptions, 'legacyFirebaseUid'> | null {
    const legacyFirebaseUid = settings?.legacyFirebaseUid?.trim()
    if (!legacyFirebaseUid) {
        return null
    }
    const migrationState = settings?.firestoreMigrationV1
    const executionState = settings?.firestoreMigrationV1Execution
    const deltaCompleted =
        migrationState?.mode === 'delta' &&
        migrationState?.status === 'complete'
    const executionRunning = executionState?.status === 'running'
    if (deltaCompleted || executionRunning) {
        return null
    }
    return {
        legacyFirebaseUid,
    }
}
export function isMissingLegacyFirebaseUidError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error)
    return message.includes('Missing legacyFirebaseUid')
}
export function isTransientMigrationError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error)
    const lower = message.toLowerCase()
    return (
        lower.includes(' 429') ||
        lower.includes(' 500') ||
        lower.includes(' 502') ||
        lower.includes(' 503') ||
        lower.includes(' 504') ||
        lower.includes('gateway timeout') ||
        lower.includes('timing out') ||
        lower.includes('temporarily unavailable')
    )
}
export function getMigrationRetryDelayMs(params: {
    attempt: number
    baseDelayMs: number
    jitterMs: number
}): number {
    const backoff = Math.min(
        15_000,
        params.baseDelayMs * 2 ** (params.attempt - 1),
    )
    return backoff + params.jitterMs
}
