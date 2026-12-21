import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import type { InstanceBackupSettings } from '@app/common/features/self-hosting/backup-settings'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { Separator } from '@/features/core/ui/coss/separator'
import { Spinner } from '@/features/core/ui/coss/spinner'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import { AdminRow, AdminSection } from './admin-section'
import { BackupSetupForm } from './backup-setup-form'
import { operationDate } from './format-date'
import type { SelfHostingAdminLogic } from './self-hosting-admin-logic'

function locationText(settings: InstanceBackupSettings): string {
    return settings.mode === 'folder'
        ? settings.folder
        : `${settings.bucket} at ${settings.endpoint}`
}

/** Asks for a backup location first; once there is one, shows how the backups do. */
export function BackupsCard({
    logic,
    state,
    auth,
    publicOrigin,
    errorHandling,
}: {
    logic: SelfHostingAdminLogic
    state: SelfHostingAdminLogic['state']
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    publicOrigin: string
    errorHandling: ErrorHandlingBackgroundRemoteInterface
}) {
    const { backupSettings: settings, backups, status, activeAction } = state
    const configured = !!settings && settings.mode !== 'off'
    const showForm =
        !!settings?.editable && (!configured || state.editingBackups)
    const showStats = configured && !state.editingBackups

    return (
        <AdminSection
            id="settings-instance-backups"
            actionNames={['backup']}
            error={state.error}
            notice={state.notice}
            title="Backups"
            description={
                settings?.editable && !configured
                    ? 'Choose a location, and Memex saves an encrypted copy of this instance there every day.'
                    : 'Encrypted copies of this instance, made every day. The last 7 are kept.'
            }
            action={
                showStats && (
                    <Button
                        variant="outline"
                        size="sm"
                        loading={activeAction === 'backup'}
                        disabled={state.backupRunning}
                        onClick={() => void logic.requestBackup()}
                    >
                        Create backup
                    </Button>
                )
            }
        >
            {!settings && (
                <AdminRow
                    title="Backup location"
                    value={<Spinner aria-label="Loading backup settings" />}
                />
            )}
            {settings && !settings.editable && (
                <AdminRow
                    title="Backup location"
                    description="Managed by this deployment."
                />
            )}
            {showForm && (
                <BackupSetupForm
                    key={settings.mode}
                    auth={auth}
                    publicOrigin={publicOrigin}
                    errorHandling={errorHandling}
                    settings={settings}
                    onSaved={logic.backupsSaved}
                    onCancel={() => logic.setEditingBackups(false)}
                />
            )}
            {showStats && (
                <>
                    {state.backupFailure && (
                        <>
                            <AdminRow
                                title="Last backup failed"
                                description={state.backupFailure}
                                value={<Badge variant="warning">Issue</Badge>}
                            />
                            <Separator />
                        </>
                    )}
                    <AdminRow
                        title="Backup location"
                        description={locationText(settings)}
                        value={
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => logic.setEditingBackups(true)}
                            >
                                Change
                            </Button>
                        }
                    />
                    <Separator />
                    <AdminRow
                        title="Contents"
                        description={
                            settings.includesFiles
                                ? 'Database, files and settings'
                                : 'Database and settings. Your files are in S3 storage and are not part of the backup.'
                        }
                    />
                    <Separator />
                    <AdminRow
                        title="Recovery key"
                        description="Without this key, nobody can restore a backup. Keep a copy outside this server."
                        value={
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => void logic.downloadRecoveryKey()}
                            >
                                Download
                            </Button>
                        }
                    />
                    <Separator />
                    <AdminRow
                        title="Last completed"
                        value={
                            state.backupRunning ? (
                                <Badge variant="info">Running now</Badge>
                            ) : (
                                operationDate(status?.operations?.lastBackup)
                            )
                        }
                    />
                    <Separator />
                    <AdminRow title="Retained backups" value={backups.length} />
                </>
            )}
        </AdminSection>
    )
}
