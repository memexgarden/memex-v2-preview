import { Effect } from 'effect'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type {
    InstanceBackupMode,
    InstanceBackupSettings,
    InstanceBackupUpdate,
    InstanceS3Fields,
} from '@app/common/features/self-hosting/backup-settings'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import type { FeatureSettingsReader } from '../types'

type Inputs = {
    publicOrigin: string
    settings: InstanceBackupSettings
    onSaved: (settings: InstanceBackupSettings) => void
}

type State = {
    mode: InstanceBackupMode
    folder: string
    fields: InstanceS3Fields
    canSave: boolean
    saveState: TaskState
    saveError: string | null
}

type Dependencies = {
    features: FeatureSettingsReader
    errorHandling: ErrorHandlingBackgroundRemoteInterface
    initialInputs: Inputs
}

type FormValues = Pick<State, 'mode' | 'folder' | 'fields'>

function canSave({ mode, folder, fields }: FormValues): boolean {
    if (mode === 'folder') return folder.trim() !== ''
    if (mode === 's3') {
        return Object.values(fields).every((value) => value.trim() !== '')
    }
    return true
}

export class BackupSetupLogic extends Logic<Dependencies, State> {
    constructor(deps: Dependencies) {
        const { settings } = deps.initialInputs
        const values: FormValues = {
            mode: settings.mode,
            folder: settings.folder,
            fields: {
                endpoint: settings.endpoint,
                bucket: settings.bucket,
                region: settings.region,
                accessKeyId: '',
                secretAccessKey: '',
            },
        }
        super({
            deps,
            initialState: {
                ...values,
                canSave: canSave(values),
                saveState: 'pristine',
                saveError: null,
            },
        })
    }

    private change(change: Partial<FormValues>): void {
        const { mode, folder, fields } = this.state
        const values = { mode, folder, fields, ...change }
        this.setState({
            ...values,
            canSave: canSave(values),
            saveError: null,
        })
    }

    setMode = (mode: InstanceBackupMode): void => this.change({ mode })

    setFolder = (folder: string): void => this.change({ folder })

    setField = (name: keyof InstanceS3Fields, value: string): void =>
        this.change({ fields: { ...this.state.fields, [name]: value } })

    /** The server writes a test file to the location before it saves. */
    save = (): Promise<void> => {
        const { mode, folder, fields, saveState } = this.state
        if (saveState === 'running') return Promise.resolve()
        const payload: InstanceBackupUpdate =
            mode === 's3'
                ? { mode, ...fields }
                : mode === 'folder'
                  ? { mode, folder }
                  : { mode }
        const { publicOrigin } = this.currentInputs
        return this.executeTask('save', () =>
            Effect.gen({ self: this }, function* () {
                const signal = this.signal
                const saved = yield* this.deps.features.saveBackupsEffect(
                    publicOrigin,
                    payload,
                )
                if (signal.aborted) return
                this.currentInputs.onSaved(saved)
            }).pipe(
                Effect.tapError((error) =>
                    Effect.sync(() => {
                        this.deps.errorHandling.events.emitDetached({
                            type: 'captureError',
                            error,
                            options: {
                                context: 'self-hosting:backups-save',
                                errorClass: 'yellow',
                            },
                        })
                    }),
                ),
                Effect.uninterruptible,
            ),
        )
    }
}
