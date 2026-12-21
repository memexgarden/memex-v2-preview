import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@/features/cancellation/latest-request'
import type { ObsidianRuntime } from '../../../../touchpoints/obsidian/runtime'
import type { ObsidianSidebarSurfaceProps } from '../../../../touchpoints/obsidian/sidebar-surface'
import type { ObsidianSidebarBridgeConnection } from '../types'
import {
    OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
    getObsidianSidebarEmbedUrl,
    type MemexSidebarHostMessage,
} from '@/features/obsidian/sidebar-iframe-bridge'

const FEATURE_FLAGS = {
    localMarkdownRendering: true,
    localEditorDropHandling: true,
    localInlineSearchRendering: false,
} as const

type ObsidianSidebarSurfaceInputs = Pick<
    ObsidianSidebarSurfaceProps,
    | 'onHostBridgeReady'
    | 'onHostBridgeClosed'
    | 'startLoginFlow'
    | 'openExternalUrl'
>

type ObsidianSidebarSurfaceDeps = { runtime: ObsidianRuntime } & {
    initialInputs: ObsidianSidebarSurfaceInputs
}

export class ObsidianSidebarSurfaceLogic extends Logic<
    ObsidianSidebarSurfaceDeps,
    {
        initializeHostState: TaskState
        initializeHostError: string | null
        syncState: TaskState
        syncError: string | null
    }
> {
    private initialStateRequest = new LatestRequest(this.signal)
    private runtimeStateRequest = new LatestRequest(this.signal)
    readonly embedUrl = getObsidianSidebarEmbedUrl(
        this.deps.runtime.sidebarBaseUrl,
    )
    private readonly iframeOrigin = new URL(this.embedUrl).origin
    private readonly iframeRef: { current: HTMLIFrameElement | null } = {
        current: null,
    }
    private readonly controllerRef: {
        current: ObsidianSidebarBridgeConnection | null
    } = { current: null }
    private readonly syncStateRef: {
        current: {
            theme: 'light' | 'dark' | null
            authFingerprint: string | null
        }
    } = { current: { theme: null, authFingerprint: null } }

    constructor(deps: ObsidianSidebarSurfaceDeps) {
        super({
            deps,
            initialState: {
                initializeHostState: 'pristine',
                initializeHostError: null,
                syncState: 'pristine',
                syncError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.initialStateRequest = new LatestRequest(this.signal)
        this.runtimeStateRequest = new LatestRequest(this.signal)
        void this.deps.runtime.ensureContext()
        this.registerCleanup(this.connect())
        this.registerCleanup(
            this.deps.runtime.subscribeState(() => {
                void this.syncRuntimeStateToIframe()
            }),
        )
    }

    postHostMessage = (message: MemexSidebarHostMessage) => {
        this.controllerRef.current?.postMessage(message)
    }

    sendInitialHostState = async () => {
        const signal = this.initialStateRequest.start()
        this.setState({
            initializeHostState: 'running',
            initializeHostError: null,
        })
        try {
            await this.deps.runtime.ensureContext()
            if (signal.aborted) return
            const runtimeState = this.deps.runtime.getStateSnapshot()

            this.postHostMessage({
                type: 'memex:host:init',
                bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
                theme: runtimeState.colorTheme,
                baseUrl: this.deps.runtime.sidebarBaseUrl,
                hostEnvironment: 'obsidian',
                featureFlags: FEATURE_FLAGS,
            })

            const session = await this.deps.runtime.getAuthSession()
            if (signal.aborted) return

            this.postHostMessage({
                type: 'memex:host:auth-session',
                bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
                session,
            })

            this.syncStateRef.current = {
                theme: runtimeState.colorTheme,
                authFingerprint:
                    session != null
                        ? `${runtimeState.user?.id ?? ''}:${runtimeState.hasAuthSession === true}`
                        : null,
            }
            this.setState({ initializeHostState: 'success' })
        } catch (error) {
            if (!signal.aborted)
                this.setState({
                    initializeHostState: 'error',
                    initializeHostError:
                        error instanceof Error ? error.message : String(error),
                })
            throw error
        }
    }

    syncRuntimeStateToIframe = async () => {
        const controller = this.controllerRef.current
        if (!controller?.ready()) {
            return
        }

        const signal = this.runtimeStateRequest.start()
        this.setState({ syncState: 'running', syncError: null })
        try {
            const runtimeState = this.deps.runtime.getStateSnapshot()
            const previousState = this.syncStateRef.current

            if (previousState.theme !== runtimeState.colorTheme) {
                this.postHostMessage({
                    type: 'memex:host:event',
                    bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
                    event: {
                        type: 'themeChanged',
                        theme: runtimeState.colorTheme,
                    },
                })
            }

            const authFingerprint =
                runtimeState.hasAuthSession === true
                    ? `${runtimeState.user?.id ?? ''}:true`
                    : null

            if (authFingerprint !== previousState.authFingerprint) {
                const session =
                    runtimeState.hasAuthSession === true
                        ? await this.deps.runtime.getAuthSession()
                        : null
                if (signal.aborted) return
                this.postHostMessage({
                    type: 'memex:host:auth-session',
                    bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
                    session,
                })
            }

            this.syncStateRef.current = {
                theme: runtimeState.colorTheme,
                authFingerprint,
            }
            this.setState({ syncState: 'success' })
        } catch (error) {
            if (!signal.aborted)
                this.setState({
                    syncState: 'error',
                    syncError:
                        error instanceof Error ? error.message : String(error),
                })
            throw error
        }
    }

    handleIframeLoad = () => {
        this.controllerRef.current?.handleIframeLoad()
    }

    handleIframeRef = (node: HTMLIFrameElement | null) => {
        const controller = this.controllerRef.current
        if (this.iframeRef.current === node) {
            return
        }

        if (controller != null) {
            if (this.iframeRef.current != null) {
                controller.detach()
            }
            if (node != null) {
                controller.attach(node)
            }
        }

        this.iframeRef.current = node
    }

    /** Starts the iframe bridge; the callbacks are read when they are needed. */
    private connect(): () => void {
        const controller = this.deps.runtime.sidebarBridge.createConnection({
            iframeOrigin: this.iframeOrigin,
            bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
            onReady: () => {
                void this.sendInitialHostState()
                    .then(() => {})
                    .then(() => {
                        if (
                            !this.signal.aborted &&
                            this.controllerRef.current === controller
                        ) {
                            this.currentInputs.onHostBridgeReady?.(
                                this.postHostMessage,
                            )
                        }
                    })
                    .catch((error) => {
                        if (
                            this.signal.aborted ||
                            this.controllerRef.current !== controller
                        )
                            return
                        this.deps.runtime.logger.warn(
                            '[Memex Obsidian] Failed to initialize hosted dashboard state',
                            { error },
                        )
                    })
            },
            onBridgeVersionMismatch: (message) => {
                this.deps.runtime.logger.warn(
                    '[Memex Obsidian] Hosted dashboard bridge version mismatch',
                    {
                        expectedVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
                        receivedVersion: message.bridgeVersion,
                    },
                )
            },
            onReadyTimeout: () => {
                this.deps.runtime.logger.warn(
                    '[Memex Obsidian] Hosted dashboard did not finish loading before the bridge timeout.',
                )
            },
            onRequestAuth: () => {
                void this.currentInputs.startLoginFlow()
            },
            onOpenExternalUrl: (url) => {
                void this.currentInputs.openExternalUrl(url)
            },
            onNativeAction: (message) => {
                this.deps.runtime.logger.warn(
                    '[Memex Obsidian] Unsupported iframe native action',
                    { action: message.action },
                )
            },
            onTelemetry: (message) => {
                this.deps.runtime.logger.warn(
                    '[Memex Obsidian] Hosted dashboard telemetry',
                    { name: message.name, payload: message.payload },
                )
            },
        })

        this.controllerRef.current = controller
        if (this.iframeRef.current != null) {
            controller.attach(this.iframeRef.current)
        }

        return () => {
            this.initialStateRequest.cancel()
            this.runtimeStateRequest.cancel()
            controller.detach()
            this.controllerRef.current = null
            this.currentInputs.onHostBridgeClosed?.()
        }
    }
}
