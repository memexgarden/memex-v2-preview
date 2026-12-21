import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@/features/cancellation/latest-request'
import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import type { MemexWebRuntimeConfig } from '@app/common/features/self-hosting/runtime-config'
import type { MemexReleaseRecord } from '@app/common/features/self-hosting/releases'
import { AdminUpdateRequestError } from '../../admin-update-error'
import type { AdminUpdateServiceInterface } from '../../services/types'
export interface SelfHostingUpdateOverlayLogicDependencies {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    runtime?: MemexWebRuntimeConfig
}
export interface SelfHostingUpdateOverlayLogicState {
    visible: boolean
    release: MemexReleaseRecord | null
    installedVersion: string | null
    autoUpdates: boolean
    refreshState: TaskState
    refreshError: string | null
    updateState: TaskState
    updateError: string | null
    continueState: TaskState
    continueError: string | null
}
type Dependencies = {
    logger: LoggerServiceInterface
    adminUpdate: AdminUpdateServiceInterface
    initialInputs: SelfHostingUpdateOverlayLogicDependencies
}

export class SelfHostingUpdateOverlayLogic extends Logic<
    Dependencies,
    SelfHostingUpdateOverlayLogicState
> {
    private ready = false
    private refreshRequest = new LatestRequest(this.signal)
    constructor(deps: Dependencies) {
        super({
            deps,
            initialState: {
                visible: false,
                release: null,
                installedVersion: null,
                autoUpdates: false,
                refreshState: 'pristine',
                refreshError: null,
                updateState: 'pristine',
                updateError: null,
                continueState: 'pristine',
                continueError: null,
            },
        })
    }
    protected async onInitialize(): Promise<void> {
        this.refreshRequest = new LatestRequest(this.signal)
        this.ready = true
        this.registerCleanup(() => {
            this.ready = false
        })
        await this.refreshUpdatePrompt()
    }
    private async refreshUpdatePrompt(): Promise<void> {
        const signal = this.refreshRequest.start()
        const runtime = this.currentInputs.runtime
        if (!runtime) return
        const publicOrigin = runtime.publicOrigin
        if (signal.aborted) return
        this.setState({
            refreshState: 'running',
            refreshError: null,
        })
        try {
            const accessToken = await this.getAccessToken()
            if (signal.aborted) return
            const prompt = await this.deps.adminUpdate.check({
                publicOrigin,
                accessToken,
            })
            if (signal.aborted) return
            this.setState({
                visible:
                    prompt.state.updateAvailable &&
                    prompt.release != null &&
                    !prompt.dismissed,
                release: prompt.release,
                installedVersion: prompt.state.installedVersion,
                autoUpdates: prompt.preferences.autoUpdates,
                updateError: null,
                continueError: null,
            })
        } catch (error) {
            if (signal.aborted) return
            if (
                error instanceof AdminUpdateRequestError &&
                (error.statusCode === 401 || error.statusCode === 403)
            ) {
                return
            }
            this.deps.logger.error('Memex update prompt check failed', {
                error,
            })
            this.setState({
                refreshState: 'error',
                refreshError:
                    error instanceof Error ? error.message : String(error),
            })
        } finally {
            if (!signal.aborted && this.state.refreshState === 'running')
                this.setState({
                    refreshState: 'success',
                })
        }
    }
    protected onInputsChange(
        previous: SelfHostingUpdateOverlayLogicDependencies,
    ): void {
        if (
            this.ready &&
            previous.runtime?.instanceId !==
                this.currentInputs.runtime?.instanceId
        ) {
            void this.refreshUpdatePrompt()
        }
    }
    setAutoUpdates = (autoUpdates: boolean): void => {
        this.setState({
            autoUpdates,
        })
    }
    updateNow = async (): Promise<void> => {
        if (
            !this.state.release ||
            this.state.updateState === 'running' ||
            this.state.continueState === 'running'
        )
            return
        this.setState({
            continueError: null,
        })
        await this.executeTask('update', async () => {
            const accessToken = await this.getAccessToken()
            await this.deps.adminUpdate.saveChoice({
                publicOrigin: this.getPublicOrigin(),
                accessToken,
                choice: {
                    autoUpdates: this.state.autoUpdates,
                    dismissedVersion: null,
                },
            })
            await this.deps.adminUpdate.requestUpdate({
                publicOrigin: this.getPublicOrigin(),
                accessToken,
            })
            this.setState({
                visible: false,
            })
        })
    }
    continueWithout = async (): Promise<void> => {
        const release = this.state.release
        if (
            !release ||
            this.state.updateState === 'running' ||
            this.state.continueState === 'running'
        )
            return
        this.setState({
            updateError: null,
        })
        await this.executeTask('continue', async () => {
            const accessToken = await this.getAccessToken()
            await this.deps.adminUpdate.saveChoice({
                publicOrigin: this.getPublicOrigin(),
                accessToken,
                choice: {
                    autoUpdates: this.state.autoUpdates,
                    dismissedVersion: release.version,
                },
            })
            this.setState({
                visible: false,
            })
        })
    }
    private getPublicOrigin(): string {
        if (!this.currentInputs.runtime) {
            throw new Error('Self-hosted runtime configuration is missing')
        }
        return this.currentInputs.runtime.publicOrigin
    }
    private async getAccessToken(): Promise<string> {
        const session = await this.currentInputs.auth.refreshIdToken()
        return session.accessToken
    }
}
