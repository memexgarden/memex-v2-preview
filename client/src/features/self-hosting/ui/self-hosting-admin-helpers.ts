import type { InstanceBackupSettings } from '@app/common/features/self-hosting/backup-settings'
import type { FeatureSettingsReader } from '../types'
import type { AdminStatus } from './self-hosting-admin-logic'

export function isBackupOperation(operation: string): boolean {
    return operation.startsWith('backup-request-')
}

export function latestBackupFailure(
    operations: AdminStatus['operations'],
): string | null {
    const completedAt = operations?.lastBackup?.completedAt
    const latest = operations?.failures
        .filter(
            ({ operation, failedAt }) =>
                isBackupOperation(operation) &&
                failedAt &&
                (typeof completedAt !== 'string' || failedAt > completedAt),
        )
        .sort((a, b) => (b.failedAt ?? '').localeCompare(a.failedAt ?? ''))[0]
    return latest ? (latest.error ?? 'No reason was recorded.') : null
}

export function cachedBackups(
    features: FeatureSettingsReader,
    publicOrigin: string,
): {
    backups: string[]
    backupSettings: InstanceBackupSettings | null
    backupsLoadError: string | null
} {
    const entry = features.state.backupsByOrigin[publicOrigin]
    return {
        backups: entry?.backups ?? [],
        backupSettings: entry?.settings ?? null,
        backupsLoadError:
            features.state.backupsLoadErrorByOrigin[publicOrigin] ?? null,
    }
}
