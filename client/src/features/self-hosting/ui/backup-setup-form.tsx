import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import type {
    InstanceBackupMode,
    InstanceBackupSettings,
} from '@app/common/features/self-hosting/backup-settings'
import { useLogic } from '@/features/core/logic/use-logic'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { Form } from '@/features/core/ui/coss/form'
import { Label } from '@/features/core/ui/coss/label'
import { RadioGroup, RadioGroupItem } from '@/features/core/ui/coss/radio-group'
import { Separator } from '@/features/core/ui/coss/separator'
import { useGlobalReader } from '@/features/core/ui/global-logic-provider'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import { AdminRow } from './admin-section'
import { BackupSetupLogic } from './backup-setup-logic'
import { AdminInputRow, S3FieldRows } from './s3-field-rows'

/** Asks where backups go; shown until they are set up, and to change the location. */
export function BackupSetupForm(props: {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    publicOrigin: string
    errorHandling: ErrorHandlingBackgroundRemoteInterface
    settings: InstanceBackupSettings
    onSaved: (settings: InstanceBackupSettings) => void
    onCancel: () => void
}) {
    const features = useGlobalReader('selfHostingFeatures')
    const { logic, state } = useLogic({
        LogicClass: BackupSetupLogic,
        deps: {
            features,
            errorHandling: props.errorHandling,
        },
        inputs: {
            publicOrigin: props.publicOrigin,
            settings: props.settings,
            onSaved: props.onSaved,
        },
    })
    const { mode, folder, fields, saveError } = state
    const saving = state.saveState === 'running'
    const configured = props.settings.mode !== 'off'

    return (
        <Form
            onSubmit={(event) => {
                event.preventDefault()
                void logic.save()
            }}
        >
            <AdminRow
                title="Backup location"
                description="A backup outside this server survives when the server does not."
            >
                <RadioGroup
                    aria-label="Backup location"
                    value={mode}
                    disabled={saving}
                    onValueChange={(value: InstanceBackupMode) =>
                        logic.setMode(value)
                    }
                >
                    <Label>
                        <RadioGroupItem value="off" />
                        No backups
                    </Label>
                    <Label>
                        <RadioGroupItem value="folder" />
                        Folder on this server
                    </Label>
                    <Label>
                        <RadioGroupItem value="s3" />
                        External, S3-compatible storage
                    </Label>
                </RadioGroup>
            </AdminRow>
            {mode === 's3' && (
                <S3FieldRows
                    fields={fields}
                    disabled={saving}
                    onChange={logic.setField}
                />
            )}
            {mode === 'folder' && (
                <>
                    <Separator />
                    <AdminInputRow
                        label="Folder path"
                        type="text"
                        placeholder="/mnt/backups"
                        value={folder}
                        disabled={saving}
                        onChange={logic.setFolder}
                    />
                </>
            )}
            {(configured || mode !== 'off') && (
                <>
                    <Separator />
                    <div className="flex flex-col items-start gap-3 px-6 py-4">
                        {saveError && (
                            <Alert variant="error">
                                <AlertDescription>{saveError}</AlertDescription>
                            </Alert>
                        )}
                        <div className="flex items-center gap-2">
                            <Button
                                type="submit"
                                variant="outline"
                                size="sm"
                                loading={saving}
                                disabled={!state.canSave}
                            >
                                {mode === 'off'
                                    ? 'Turn off backups'
                                    : configured
                                      ? 'Test and save'
                                      : 'Set up backups'}
                            </Button>
                            {configured && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={saving}
                                    onClick={props.onCancel}
                                >
                                    Cancel
                                </Button>
                            )}
                        </div>
                    </div>
                </>
            )}
        </Form>
    )
}
