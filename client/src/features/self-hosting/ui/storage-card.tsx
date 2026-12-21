import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import type { InstanceStorageMode } from '@app/common/features/self-hosting/storage-settings'
import { useLogic } from '@/features/core/logic/use-logic'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { Form } from '@/features/core/ui/coss/form'
import { Label } from '@/features/core/ui/coss/label'
import { RadioGroup, RadioGroupItem } from '@/features/core/ui/coss/radio-group'
import { Separator } from '@/features/core/ui/coss/separator'
import { Spinner } from '@/features/core/ui/coss/spinner'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import { AdminRow, AdminSection } from './admin-section'
import { S3FieldRows } from './s3-field-rows'
import { StorageCardLogic } from './storage-card-logic'

const BACKENDS = {
    local: 'Local disk',
    s3: 'S3-compatible storage',
}

export function StorageCard(props: {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    publicOrigin: string
    errorHandling: ErrorHandlingBackgroundRemoteInterface
}) {
    const { logic, state } = useLogic({
        LogicClass: StorageCardLogic,
        deps: { errorHandling: props.errorHandling },
        inputs: { auth: props.auth, publicOrigin: props.publicOrigin },
    })
    const { settings, mode, fields, loadError, saveError, saveState } = state
    const saving = saveState === 'running'

    return (
        <AdminSection
            id="settings-instance-storage"
            title="Advanced storage"
            description={
                settings?.editable
                    ? 'Choose where Memex reads and writes files. Move existing files manually when switching.'
                    : undefined
            }
        >
            {loadError && (
                <div className="flex flex-col items-start gap-3 px-6 py-4">
                    <Alert variant="error">
                        <AlertDescription>{loadError}</AlertDescription>
                    </Alert>
                    <Button variant="outline" size="sm" onClick={logic.load}>
                        Retry
                    </Button>
                </div>
            )}
            {!settings && !loadError && (
                <AdminRow
                    title="Storage backend"
                    value={<Spinner aria-label="Loading storage settings" />}
                />
            )}
            {settings && !settings.editable && (
                <AdminRow
                    title="Storage backend"
                    description="Managed by this deployment."
                    value={BACKENDS[settings.mode]}
                />
            )}
            {settings?.editable && (
                <Form
                    onSubmit={(event) => {
                        event.preventDefault()
                        void logic.save()
                    }}
                >
                    <AdminRow title="Storage backend">
                        <RadioGroup
                            aria-label="Storage backend"
                            value={mode}
                            disabled={saving}
                            onValueChange={(value: InstanceStorageMode) =>
                                logic.setMode(value)
                            }
                        >
                            <Label>
                                <RadioGroupItem value="local" />
                                {BACKENDS.local}
                            </Label>
                            <Label>
                                <RadioGroupItem value="s3" />
                                {BACKENDS.s3}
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
                    <Separator />
                    <div className="flex flex-col items-start gap-3 px-6 py-4">
                        {settings.restartRequired && (
                            <Alert variant="info">
                                <AlertDescription>
                                    Restart Memex to apply the saved storage
                                    settings.
                                </AlertDescription>
                            </Alert>
                        )}
                        {saveError && (
                            <Alert variant="error">
                                <AlertDescription>{saveError}</AlertDescription>
                            </Alert>
                        )}
                        <Button
                            type="submit"
                            variant="outline"
                            size="sm"
                            loading={saving}
                            disabled={
                                mode === 'local'
                                    ? settings.mode === 'local'
                                    : Object.values(fields).some(
                                          (value) => !value.trim(),
                                      )
                            }
                        >
                            Save storage settings
                        </Button>
                    </div>
                </Form>
            )}
        </AdminSection>
    )
}
