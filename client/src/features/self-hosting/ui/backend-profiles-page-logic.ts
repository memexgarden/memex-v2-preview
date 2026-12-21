import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@/features/cancellation/latest-request'
import type {
    MemexBackendProfileStore,
    MemexStoredCompatibility,
} from '@/features/self-hosting/profiles'
import {
    MEMEX_BACKEND_PROFILE_COMMAND,
    type MemexBackendProfileCommand,
} from '../extension/backend-profiles'
import type { MemexServerUpdatePageStatus } from '../extension/server-update'
import type { ExtUIContextType } from '@/ui-scripts/types'

const SERVER_UPDATE_POLL_MS = 3_000

type ListResponse = {
    ok: boolean
    error?: string
    store?: MemexBackendProfileStore
    compatibility?: Record<string, MemexStoredCompatibility>
}

type CommandResponse = {
    ok?: boolean
    error?: string
    serverUpdate?: MemexServerUpdatePageStatus
    update?: MemexServerUpdatePageStatus['update']
}

type Dependencies = {
    bgModules: Pick<ExtUIContextType['bgModules'], 'errorHandling'>
}

async function sendCommand(
    command: MemexBackendProfileCommand,
): Promise<CommandResponse> {
    const response = (await chrome.runtime.sendMessage(
        command,
    )) as CommandResponse | null
    if (!response?.ok) {
        throw new Error(response?.error ?? 'The extension did not respond')
    }
    return response
}

export class BackendProfilesPageLogic extends Logic<
    Dependencies,
    {
        refreshState: TaskState
        refreshError: string | null
        store: MemexBackendProfileStore | null
        compatibility: Record<string, MemexStoredCompatibility>
        origin: string
        busy: string | null
        error: string | null
        /** The server update of the active profile, from the background. */
        serverUpdate: MemexServerUpdatePageStatus | null
        serverUpdateLoadState: TaskState
        serverUpdateLoadError: string | null
        updateServerState: TaskState
        updateServerError: string | null
    }
> {
    private refreshRequest = new LatestRequest(this.signal)
    private serverUpdatePollTimer: ReturnType<typeof setTimeout> | undefined

    setStore = (value: MemexBackendProfileStore | null) => {
        this.setState({ store: value })
    }
    setCompatibility = (value: Record<string, MemexStoredCompatibility>) => {
        this.setState({ compatibility: value })
    }
    setOrigin = (value: string) => {
        this.setState({ origin: value })
    }
    setBusy = (value: string | null) => {
        this.setState({ busy: value })
    }
    setError = (value: string | null) => {
        this.setState({ error: value })
    }

    constructor(deps: Dependencies) {
        super({
            deps,
            initialState: {
                refreshState: 'pristine',
                refreshError: null,
                store: null,
                compatibility: {},
                origin: '',
                busy: null,
                error: null,
                serverUpdate: null,
                serverUpdateLoadState: 'pristine',
                serverUpdateLoadError: null,
                updateServerState: 'pristine',
                updateServerError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.refreshRequest = new LatestRequest(this.signal)
        this.registerCleanup(() => clearTimeout(this.serverUpdatePollTimer))
        void this.refresh().catch((caught: unknown) =>
            this.setError(
                caught instanceof Error ? caught.message : String(caught),
            ),
        )
        void this.loadServerUpdate()
    }

    private captureError(error: unknown, context: string): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: { context, errorClass: 'red' },
        })
    }

    loadServerUpdate = async (): Promise<void> => {
        const signal = this.signal
        await this.executeTask('serverUpdateLoad', async () => {
            try {
                await this.readServerUpdate(signal)
            } catch (error) {
                if (signal.aborted) return
                this.captureError(error, 'self-hosting:server-update-status')
                throw error
            }
        })
    }

    private async readServerUpdate(signal: AbortSignal): Promise<void> {
        clearTimeout(this.serverUpdatePollTimer)
        const response = await sendCommand({
            type: MEMEX_BACKEND_PROFILE_COMMAND,
            action: 'server-update-status',
        })
        if (signal.aborted) return
        const serverUpdate = response.serverUpdate ?? null
        this.setState({ serverUpdate })
        if (serverUpdate?.update?.status !== 'running') return
        this.serverUpdatePollTimer = setTimeout(() => {
            void this.readServerUpdate(signal).catch((error: unknown) => {
                if (signal.aborted) return
                this.captureError(error, 'self-hosting:server-update-status')
                const current = this.state.serverUpdate
                this.setState({
                    // The page lost track of the update; the error offers a
                    // retry instead of a spinner that never ends.
                    serverUpdate: current ? { ...current, update: null } : null,
                    serverUpdateLoadState: 'error',
                    serverUpdateLoadError:
                        error instanceof Error ? error.message : String(error),
                })
            })
        }, SERVER_UPDATE_POLL_MS)
    }

    /** The background sends the request with the admin's session. */
    updateServer = async (): Promise<void> => {
        const signal = this.signal
        await this.executeTask('updateServer', async () => {
            try {
                const response = await sendCommand({
                    type: MEMEX_BACKEND_PROFILE_COMMAND,
                    action: 'request-server-update',
                })
                if (signal.aborted) return
                const current = this.state.serverUpdate
                if (current && response.update) {
                    this.setState({
                        serverUpdate: { ...current, update: response.update },
                    })
                }
                await this.readServerUpdate(signal).catch((error: unknown) => {
                    if (!signal.aborted) throw error
                })
            } catch (error) {
                this.captureError(error, 'self-hosting:server-update-request')
                throw error
            }
        })
    }

    runProfileAction = async (key: string, action: () => Promise<void>) => {
        this.setBusy(key)
        this.setError(null)
        try {
            await action()
            await this.refresh()
            void this.loadServerUpdate()
        } catch (caught) {
            this.setError(
                caught instanceof Error ? caught.message : String(caught),
            )
        } finally {
            this.setBusy(null)
        }
    }

    refresh = async () => {
        const signal = this.refreshRequest.start()
        this.setState({ refreshState: 'running', refreshError: null })
        try {
            const response = (await chrome.runtime.sendMessage({
                type: MEMEX_BACKEND_PROFILE_COMMAND,
                action: 'list',
            } satisfies MemexBackendProfileCommand)) as ListResponse
            if (signal.aborted) return
            if (!response?.ok || !response.store) {
                throw new Error(
                    response?.error ?? 'Could not load backend profiles',
                )
            }
            this.setStore(response.store)
            this.setCompatibility(response.compatibility ?? {})
            this.setState({ refreshState: 'success' })
        } catch (error) {
            if (!signal.aborted)
                this.setState({
                    refreshState: 'error',
                    refreshError:
                        error instanceof Error ? error.message : String(error),
                })
            throw error
        }
    }
}
