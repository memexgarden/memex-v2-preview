import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import type {
    InstanceStorageMode,
    InstanceStorageSettings,
    InstanceStorageUpdate,
} from '@app/common/features/self-hosting/storage-settings'
import { LatestRequest } from '@/features/cancellation/latest-request'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import { AdminUpdateService } from '../services/admin-update-service'

type Inputs = {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    publicOrigin: string
}

type StorageFields = Omit<
    Extract<InstanceStorageUpdate, { mode: 's3' }>,
    'mode'
>

type State = {
    loadState: TaskState
    loadError: string | null
    saveState: TaskState
    saveError: string | null
    settings: InstanceStorageSettings | null
    mode: InstanceStorageMode
    fields: StorageFields
}

type Dependencies = {
    errorHandling: ErrorHandlingBackgroundRemoteInterface
    initialInputs: Inputs
}

export class StorageCardLogic extends Logic<Dependencies, State> {
    private readonly loadRequest = new LatestRequest(this.signal)

    constructor(deps: Dependencies) {
        super({
            deps,
            initialState: {
                loadState: 'pristine',
                loadError: null,
                saveState: 'pristine',
                saveError: null,
                settings: null,
                mode: 'local',
                fields: {
                    endpoint: '',
                    bucket: '',
                    region: '',
                    accessKeyId: '',
                    secretAccessKey: '',
                },
            },
        })
    }

    protected onInitialize(): Promise<void> {
        return this.load()
    }

    protected onInputsChange(previous: Inputs): void {
        if (
            previous.publicOrigin !== this.currentInputs.publicOrigin ||
            previous.auth !== this.currentInputs.auth
        ) {
            void this.load()
        }
    }

    private sync(settings: InstanceStorageSettings): void {
        this.setState({
            settings,
            mode: settings.mode,
            fields: {
                endpoint: settings.endpoint,
                bucket: settings.bucket,
                region: settings.region,
                accessKeyId: '',
                secretAccessKey: '',
            },
        })
    }

    private report(error: unknown, action: 'load' | 'save'): void {
        this.deps.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: `self-hosting:storage-${action}`,
                errorClass: 'yellow',
            },
        })
    }

    load = async (): Promise<void> => {
        await this.executeTask('load', async () => {
            const signal = this.loadRequest.start()
            const { auth, publicOrigin } = this.currentInputs
            try {
                const session = await auth.refreshIdToken()
                if (signal.aborted || this.signal.aborted) return
                const settings = await new AdminUpdateService().getStorage({
                    publicOrigin,
                    accessToken: session.accessToken,
                    signal,
                })
                if (signal.aborted || this.signal.aborted) return
                this.sync(settings)
            } catch (error) {
                if (signal.aborted || this.signal.aborted) return
                this.report(error, 'load')
                throw error
            }
        })
    }

    setMode = (mode: InstanceStorageMode): void => {
        this.setState({ mode, saveError: null })
    }

    setField = (field: keyof StorageFields, value: string): void => {
        this.setState({
            fields: { ...this.state.fields, [field]: value },
            saveError: null,
        })
    }

    save = async (): Promise<void> => {
        const { settings, mode, fields, saveState } = this.state
        if (!settings?.editable || saveState === 'running') return
        const update: InstanceStorageUpdate =
            mode === 's3' ? { mode, ...fields } : { mode }
        const { auth, publicOrigin } = this.currentInputs

        await this.executeTask('save', async () => {
            try {
                const session = await auth.refreshIdToken()
                const saved = await new AdminUpdateService().saveStorage({
                    publicOrigin,
                    accessToken: session.accessToken,
                    payload: update,
                })
                if (
                    this.signal.aborted ||
                    this.currentInputs.publicOrigin !== publicOrigin
                )
                    return
                this.sync(saved)
            } catch (error) {
                this.report(error, 'save')
                throw error
            }
        })
    }
}
