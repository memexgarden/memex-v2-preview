import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@app/common/features/cancellation/latest-request'
import type { SelfServeMigrationStatus } from '@app/common/features/user-data-migration/types'
import type { AuthBackgroundRemoteInterface } from '@/features/auth/background/types'
import {
    clearV1MigrationStarted,
    markV1MigrationStarted,
} from '../local-storage'

const STATUS_POLL_INTERVAL_MS = 15_000

export interface MigrationStatusBannerLogicDeps {
    auth: AuthBackgroundRemoteInterface
    onVisibilityChange: (visible: boolean) => void
}

export interface MigrationStatusBannerLogicState {
    status: SelfServeMigrationStatus | null
    refreshState: TaskState
    refreshError: string | null
    dismissState: TaskState
    dismissError: string | null
}

export class MigrationStatusBannerLogic extends Logic<
    Pick<MigrationStatusBannerLogicDeps, 'auth'> & {
        initialInputs: Pick<
            MigrationStatusBannerLogicDeps,
            'onVisibilityChange'
        >
    },
    MigrationStatusBannerLogicState
> {
    private pollInterval: number | null = null
    private connected = false
    private refreshRequest = new LatestRequest(this.signal)

    constructor(
        deps: Pick<MigrationStatusBannerLogicDeps, 'auth'> & {
            initialInputs: Pick<
                MigrationStatusBannerLogicDeps,
                'onVisibilityChange'
            >
        },
    ) {
        super({
            deps,
            initialState: {
                status: null,
                refreshState: 'pristine',
                refreshError: null,
                dismissState: 'pristine',
                dismissError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.connect()
        await this.refresh().catch(() => undefined)
    }

    private connect(): void {
        this.refreshRequest = new LatestRequest(this.signal)
        this.connected = true
        window.addEventListener('focus', this.handleWindowFocus)
    }

    private disconnect(): void {
        this.refreshRequest.cancel()
        window.removeEventListener('focus', this.handleWindowFocus)
        this.stopPolling()
        if (this.connected) {
            this.connected = false
            this.currentInputs.onVisibilityChange(false)
        }
    }

    protected async onCleanup(): Promise<void> {
        this.disconnect()
    }

    private handleWindowFocus = (): void => {
        void this.refresh().catch(() => undefined)
    }

    private stopPolling(): void {
        if (this.pollInterval != null) {
            window.clearInterval(this.pollInterval)
            this.pollInterval = null
        }
    }

    private syncPolling(status: SelfServeMigrationStatus | null): void {
        const shouldPoll =
            status?.status === 'queued' ||
            status?.status === 'running' ||
            status?.status === 'finalizing'
        if (!shouldPoll) {
            this.stopPolling()
            return
        }
        if (this.pollInterval == null) {
            this.pollInterval = window.setInterval(() => {
                void this.refresh().catch(() => undefined)
            }, STATUS_POLL_INTERVAL_MS)
        }
    }

    refresh = async (): Promise<void> => {
        if (!this.connected) {
            return
        }
        const signal = this.refreshRequest.start()
        this.setState({ refreshState: 'running', refreshError: null })
        try {
            const result = await this.deps.auth.getSelfServeMigrationStatus()
            if (signal.aborted || !this.connected) {
                return
            }
            const status =
                'status' in result
                    ? (result.status as SelfServeMigrationStatus | null)
                    : null
            const visible = status != null && status.dismissedAt == null
            if (!status || status.dismissedAt) {
                clearV1MigrationStarted()
            } else if (status) {
                markV1MigrationStarted(status)
            }
            this.setState({
                status: visible ? status : null,
                refreshState: 'success',
            })
            this.currentInputs.onVisibilityChange(visible)
            this.syncPolling(visible ? status : null)
        } catch (error) {
            if (signal.aborted) return
            this.setState({
                refreshState: 'error',
                refreshError:
                    error instanceof Error ? error.message : String(error),
            })
            throw error
        }
    }

    dismiss = async (): Promise<void> => {
        if (
            this.state.status?.status !== 'completed' ||
            this.state.dismissState === 'running'
        ) {
            return
        }
        let failure: { error: unknown } | undefined
        await this.executeTask('dismiss', async () => {
            try {
                await this.deps.auth.dismissSelfServeMigration()
                this.refreshRequest.cancel()
                clearV1MigrationStarted()
                this.setState({ status: null })
                this.currentInputs.onVisibilityChange(false)
                this.stopPolling()
            } catch (error) {
                failure = { error }
                throw error
            }
        })
        if (failure) throw failure.error
    }
}
