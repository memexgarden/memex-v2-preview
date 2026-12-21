import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { runTask } from '@app/common/features/core/logic/logic-task'
import { LatestRequest } from '@/features/cancellation/latest-request'
import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import type { InstanceBackupSettings } from '@app/common/features/self-hosting/backup-settings'
import type {
    MemexReleaseRecord,
    MemexUpdateState,
} from '@app/common/features/self-hosting/releases'
import type { MemexWebRuntimeConfig } from '@app/common/features/self-hosting/runtime-config'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import type { FeatureSettingsReader } from '../types'
import {
    cachedBackups,
    isBackupOperation,
    latestBackupFailure,
} from './self-hosting-admin-helpers'

type DiagnosticCheck = {
    ok: boolean
    message: string
    details?: Record<string, unknown>
}

export type AdminStatus = {
    admin: { id: string; email: string }
    generatedAt: string
    ready: boolean
    instance: {
        instanceId: string
        displayName: string
        publicOrigin: string
        serverVersion: string
        protocolVersion: number
        schemaVersion: number
    }
    runtime: {
        nodeVersion: string
        platform: string
        architecture: string
        uptimeSeconds: number
        memory: { rss?: number }
        storageMode?: string
    }
    checks: Record<string, DiagnosticCheck>
    update: MemexUpdateState
    capabilities: Record<string, unknown>
    operations?: {
        lastBackup: Record<string, unknown> | null
        lastUpdate: Record<string, unknown> | null
        lastRestore: Record<string, unknown> | null
        pending: string[]
        failures: Array<{
            operation: string
            error: string | null
            failedAt: string | null
        }>
    }
}

/** What an action reported; the page shows it in the section of that action. */
export type AdminActionMessage = { action: string; message: string }

type UpdateResponse = {
    state: MemexUpdateState
    release: MemexReleaseRecord | null
}

const REFRESH_INTERVAL_MS = 30_000
const RUNNING_REFRESH_MS = 3_000

type Dependencies = {
    errorHandling: ErrorHandlingBackgroundRemoteInterface
    features: FeatureSettingsReader
}
type Inputs = {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    runtime: MemexWebRuntimeConfig
}

export class SelfHostingAdminLogic extends Logic<
    Dependencies & {
        initialInputs: Inputs
    },
    {
        refreshState: TaskState
        refreshError: string | null
        updateCheckState: TaskState
        updateCheckError: string | null
        updateState: TaskState
        updateError: string | null
        backupState: TaskState
        backupError: string | null
        recoveryKeyState: TaskState
        recoveryKeyError: string | null
        diagnosticsState: TaskState
        diagnosticsError: string | null
        status: AdminStatus | null
        backups: string[]
        backupSettings: InstanceBackupSettings | null
        editingBackups: boolean
        backupRunning: boolean
        /** Why the latest backup failed; null once a later one completed. */
        backupFailure: string | null
        loading: boolean
        activeAction: string | null
        error: AdminActionMessage | null
        notice: AdminActionMessage | null
    }
> {
    private get runtime() {
        return this.currentInputs.runtime
    }
    private refreshRequest = new LatestRequest(this.signal)
    private stopPolling: (() => void) | null = null
    private releaseBackupsHold: (() => void) | null = null
    private lastBackupsLoadError: string | null = null

    setStatus = (value: AdminStatus | null) => {
        this.setState({ status: value })
    }
    setEditingBackups = (value: boolean) => {
        this.setState({ editingBackups: value, notice: null })
    }
    backupsSaved = (settings: InstanceBackupSettings) => {
        this.setState({
            backupSettings: settings,
            editingBackups: false,
            notice: {
                action: 'backup',
                message:
                    settings.mode === 'off'
                        ? 'Backups are off. Earlier backups stay where they are.'
                        : 'Backups are set up. The first one is running now.',
            },
        })
        void this.refresh()
    }
    setLoading = (value: boolean) => {
        this.setState({ loading: value })
    }
    setActiveAction = (value: string | null) => {
        this.setState({ activeAction: value })
    }
    setError = (value: AdminActionMessage | null) => {
        this.setState({ error: value })
    }
    setNotice = (value: AdminActionMessage | null) => {
        this.setState({ notice: value })
    }

    constructor(
        deps: Dependencies & {
            initialInputs: Inputs
        },
    ) {
        const cached = cachedBackups(
            deps.features,
            deps.initialInputs.runtime.publicOrigin,
        )
        super({
            deps,
            initialState: {
                refreshState: 'pristine',
                refreshError: null,
                updateCheckState: 'pristine',
                updateCheckError: null,
                updateState: 'pristine',
                updateError: null,
                backupState: 'pristine',
                backupError: null,
                recoveryKeyState: 'pristine',
                recoveryKeyError: null,
                diagnosticsState: 'pristine',
                diagnosticsError: null,
                status: null,
                backups: cached.backups,
                backupSettings: cached.backupSettings,
                editingBackups: false,
                backupRunning: false,
                backupFailure: null,
                loading: true,
                activeAction: null,
                error: cached.backupsLoadError
                    ? { action: 'backup', message: cached.backupsLoadError }
                    : null,
                notice: null,
            },
        })
        this.lastBackupsLoadError = cached.backupsLoadError
    }

    protected async onInitialize(): Promise<void> {
        this.refreshRequest = new LatestRequest(this.signal)
        this.registerCleanup(() => {
            this.releaseBackupsHold?.()
            this.releaseBackupsHold = null
        })
        this.registerCleanup(
            this.deps.features.subscribe(() => this.showCachedBackups()),
        )
        this.showCachedBackups()
        this.holdBackups()
        this.startPolling()
    }

    protected onInputsChange(previous: Inputs): void {
        if (
            previous.auth !== this.currentInputs.auth ||
            previous.runtime.publicOrigin !== this.runtime.publicOrigin
        ) {
            this.showCachedBackups()
            this.holdBackups()
            this.startPolling()
        }
    }

    private holdBackups(): void {
        const { publicOrigin } = this.runtime
        this.releaseBackupsHold?.()
        this.releaseBackupsHold = this.deps.features.holdBackups(publicOrigin)
        void this.deps.features.ensureBackups(publicOrigin)
    }

    private showCachedBackups(): void {
        const { backups, backupSettings, backupsLoadError } = cachedBackups(
            this.deps.features,
            this.runtime.publicOrigin,
        )
        const previousError = this.lastBackupsLoadError
        this.lastBackupsLoadError = backupsLoadError
        this.setState({
            backups,
            backupSettings,
            ...(backupsLoadError && backupsLoadError !== previousError
                ? { error: { action: 'backup', message: backupsLoadError } }
                : !backupsLoadError &&
                    previousError &&
                    this.state.error?.action === 'backup' &&
                    this.state.error.message === previousError
                  ? { error: null }
                  : {}),
        })
    }

    /** Loads now and every 30 seconds; a new start resets the interval. */
    private startPolling(): void {
        this.stopPolling?.()
        void this.refresh({ refreshBackups: false })
        const timer = window.setInterval(
            () => void this.refresh(),
            REFRESH_INTERVAL_MS,
        )
        this.stopPolling = this.registerCleanup(() =>
            window.clearInterval(timer),
        )
    }

    request = async <T>(pathname: string, init?: RequestInit): Promise<T> => {
        const ownerSignal = this.signal
        const method = init?.method?.toUpperCase() ?? 'GET'
        const signal =
            method === 'GET' || method === 'HEAD'
                ? init?.signal
                    ? combineSignals(ownerSignal, init.signal)
                    : ownerSignal
                : undefined
        const session = await this.currentInputs.auth.refreshIdToken()
        signal?.throwIfAborted()
        const response = await fetch(
            `${this.runtime.publicOrigin}${pathname}`,
            {
                ...init,
                signal,
                headers: {
                    accept: 'application/json',
                    Authorization: `Bearer ${session.accessToken}`,
                    ...(init?.body
                        ? { 'Content-Type': 'application/json' }
                        : {}),
                    ...init?.headers,
                },
            },
        )
        const body = (await response.json().catch((error: unknown) => {
            if (signal?.aborted) throw error
            return null
        })) as {
            message?: string
        } | null
        if (!response.ok) {
            throw new Error(
                body?.message ?? `The server returned HTTP ${response.status}`,
            )
        }
        return body as T
    }

    private requestEffect<T>(
        pathname: string,
        init?: RequestInit,
    ): Effect.Effect<T, unknown> {
        const method = init?.method?.toUpperCase() ?? 'GET'
        const isRead = method === 'GET' || method === 'HEAD'
        const effect = Effect.tryPromise({
            try: (requestSignal) =>
                this.request<T>(
                    pathname,
                    isRead
                        ? {
                              ...init,
                              signal: init?.signal
                                  ? combineSignals(init.signal, requestSignal)
                                  : requestSignal,
                          }
                        : init,
                ),
            catch: (error) => error,
        })
        return isRead ? effect : Effect.uninterruptible(effect)
    }

    // One task per action, so an action does not wait for another one to end.
    runAction = (
        task:
            | 'updateCheck'
            | 'update'
            | 'backup'
            | 'recoveryKey'
            | 'diagnostics',
        action: string,
        operation: () => Effect.Effect<string, unknown>,
    ): Promise<void> => {
        const signal = this.signal
        return this.executeTask(task, () =>
            Effect.gen({ self: this }, function* () {
                this.setActiveAction(action)
                this.setError(null)
                this.setNotice(null)
                const notice = yield* operation()
                if (signal.aborted) return
                this.setNotice({ action, message: notice })
                yield* Effect.promise(() => this.refresh())
            }).pipe(
                Effect.tapError((caught) =>
                    Effect.sync(() => {
                        if (signal.aborted) return
                        const message = this.captureError(caught, action)
                        this.setError({ action, message })
                    }),
                ),
                Effect.ensuring(
                    Effect.sync(() => {
                        if (!signal.aborted) this.setActiveAction(null)
                    }),
                ),
            ),
        )
    }

    private captureError(error: unknown, action: string): string {
        this.deps.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: `instance-admin-${action}`,
                errorClass: 'yellow',
            },
        })
        return error instanceof Error ? error.message : String(error)
    }

    checkForUpdates = (): Promise<void> =>
        this.runAction('updateCheck', 'update-check', () =>
            this.checkForUpdatesEffect(),
        )

    private checkForUpdatesEffect(): Effect.Effect<string, unknown> {
        return Effect.gen({ self: this }, function* () {
            const result = yield* this.requestEffect<UpdateResponse>(
                '/api/admin/updates/check',
                { method: 'POST' },
            )
            return result.state.updateAvailable
                ? `Server ${result.state.latestVersion} is available.`
                : (result.state.error ?? 'The server is up to date.')
        })
    }

    requestUpdate = (): Promise<void> =>
        this.runAction('update', 'update', () => this.requestUpdateEffect())

    private requestUpdateEffect(): Effect.Effect<string, unknown> {
        return Effect.gen({ self: this }, function* () {
            const result = yield* this.requestEffect<UpdateResponse>(
                '/api/admin/updates/request',
                { method: 'POST' },
            )
            return `Update to ${result.release?.version ?? 'the latest release'} was queued. A backup will run first.`
        })
    }

    requestBackup = (): Promise<void> =>
        this.runAction('backup', 'backup', () => this.requestBackupEffect())

    private requestBackupEffect(): Effect.Effect<string, unknown> {
        return Effect.gen({ self: this }, function* () {
            yield* this.requestEffect('/api/admin/backups', { method: 'POST' })
            return 'The backup is running.'
        })
    }

    downloadRecoveryKey = (): Promise<void> =>
        this.runAction('recoveryKey', 'backup', () =>
            this.downloadRecoveryKeyEffect(),
        )

    private downloadRecoveryKeyEffect(): Effect.Effect<string, unknown> {
        return Effect.gen({ self: this }, function* () {
            const { recoveryKey } = yield* this.requestEffect<{
                recoveryKey: string
            }>('/api/admin/backups/recovery-key')
            yield* Effect.try({
                try: () =>
                    this.download('memex-recovery-key.txt', `${recoveryKey}\n`),
                catch: (error) => error,
            })
            return 'Recovery key downloaded. Keep it somewhere safe.'
        })
    }

    private download(
        filename: string,
        content: string,
        type = 'text/plain',
    ): void {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(new Blob([content], { type }))
        link.download = filename
        link.click()
        URL.revokeObjectURL(link.href)
    }

    downloadDiagnostics = (): Promise<void> =>
        this.runAction('diagnostics', 'diagnostics', () =>
            this.downloadDiagnosticsEffect(),
        )

    private downloadDiagnosticsEffect(): Effect.Effect<string, unknown> {
        return Effect.gen({ self: this }, function* () {
            const diagnostics = yield* this.requestEffect<
                Record<string, unknown>
            >('/api/admin/diagnostics')
            yield* Effect.try({
                try: () =>
                    this.download(
                        `memex-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
                        `${JSON.stringify(diagnostics, null, 2)}\n`,
                        'application/json',
                    ),
                catch: (error) => error,
            })
            return 'Diagnostics downloaded.'
        })
    }

    refresh = ({
        refreshBackups = true,
    }: { refreshBackups?: boolean } = {}): Promise<void> => {
        const signal = this.refreshRequest.start()
        return runTask({
            task: () => this.refreshEffect(signal, refreshBackups),
            signal,
            deps: this.deps,
            name: 'refresh',
        }).then(() => undefined)
    }

    private refreshEffect(
        signal: AbortSignal,
        refreshBackups: boolean,
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            this.setState({ refreshState: 'running', refreshError: null })
            this.setError(null)
            const [nextStatus] = yield* Effect.all(
                [
                    this.requestEffect<AdminStatus>('/api/admin/status', {
                        signal,
                    }),
                    refreshBackups
                        ? Effect.promise(() =>
                              this.deps.features.refreshBackups(
                                  this.runtime.publicOrigin,
                              ),
                          )
                        : Effect.void,
                ],
                { concurrency: 'unbounded' },
            )
            if (signal.aborted) return
            this.setStatus(nextStatus)
            const operations = nextStatus.operations
            const backupRunning = !!operations?.pending.some(isBackupOperation)
            // The rows now show the result of a run that the notice announced.
            if (
                this.state.backupRunning &&
                !backupRunning &&
                this.state.notice?.action === 'backup'
            ) {
                this.setNotice(null)
            }
            this.setState({
                backupRunning,
                backupFailure: latestBackupFailure(operations),
            })
            if (backupRunning) {
                window.setTimeout(() => {
                    if (!signal.aborted) void this.refresh()
                }, RUNNING_REFRESH_MS)
            }
            this.setState({ refreshState: 'success' })
        }).pipe(
            Effect.tapError((caught) =>
                Effect.sync(() => {
                    if (signal.aborted) return
                    const message = this.captureError(caught, 'refresh')
                    this.setState({
                        refreshState: 'error',
                        refreshError: message,
                    })
                    this.setError({ action: 'refresh', message })
                }),
            ),
            Effect.ensuring(
                Effect.sync(() => {
                    if (!signal.aborted) this.setLoading(false)
                }),
            ),
        )
    }
}
