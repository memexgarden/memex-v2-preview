import { attachUiStylesToShadowRoot } from '@/features/ui-theme/shadow-root-styles'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { KindleImportStatus } from '@app/common/features/books/kindle-import'
import { forceKindleImportSync } from '../start-login-flow'
import type { KindleNotebookSyncButtonProps } from './notebook-sync-button'

const KINDLE_NOTEBOOK_LOGO_SELECTOR = 'img[alt="Kindle"]'
const SYNC_BUTTON_HOST_ID = 'memex-kindle-notebook-sync-button-host'
const SYNC_BUTTON_CONTAINER_ID = 'memex-kindle-notebook-sync-button-container'

export interface KindleNotebookSyncButtonLogicState {
    shadowRoot: ShadowRoot | null
    lastSyncAt: string | null
    syncStatus: KindleImportStatus
    requestSyncState: TaskState
    requestSyncError: string | null
}

export class KindleNotebookSyncButtonLogic extends Logic<
    Pick<
        KindleNotebookSyncButtonProps & {
            browserWindow: Pick<typeof globalThis, 'MutationObserver'>
            document: Document
        },
        'bgModules' | 'browserWindow' | 'document'
    > & {
        initialInputs: Omit<
            KindleNotebookSyncButtonProps & {
                browserWindow: Pick<typeof globalThis, 'MutationObserver'>
                document: Document
            },
            'bgModules' | 'browserWindow' | 'document'
        >
    },
    KindleNotebookSyncButtonLogicState
> {
    private observer: MutationObserver | null = null

    constructor(
        deps: Pick<
            KindleNotebookSyncButtonProps & {
                browserWindow: Pick<typeof globalThis, 'MutationObserver'>
                document: Document
            },
            'bgModules' | 'browserWindow' | 'document'
        > & {
            initialInputs: Omit<
                KindleNotebookSyncButtonProps & {
                    browserWindow: Pick<typeof globalThis, 'MutationObserver'>
                    document: Document
                },
                'bgModules' | 'browserWindow' | 'document'
            >
        },
    ) {
        const props = deps.initialInputs
        super({
            deps,
            initialState: {
                shadowRoot: null,
                lastSyncAt: props.lastSyncAt ?? null,
                syncStatus: props.status ?? 'pristine',
                requestSyncState: 'pristine',
                requestSyncError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        if (this.signal.aborted) {
            return
        }
        this.setState({
            lastSyncAt: this.currentInputs.lastSyncAt ?? null,
            syncStatus: this.currentInputs.status ?? 'pristine',
        })
        this.registerCleanup(
            this.deps.bgModules.kindleImport.events.listen((event) => {
                if (event.type !== 'statusChanged') {
                    return
                }

                const nextLastSyncAt = event.state.settings?.lastSyncAt
                const nextSyncStatus =
                    event.state.settings?.status ??
                    (event.state.isSyncing ? 'running' : 'pristine')
                this.setState({
                    ...(nextLastSyncAt ? { lastSyncAt: nextLastSyncAt } : {}),
                    syncStatus: nextSyncStatus,
                    ...(nextSyncStatus === 'success' &&
                    nextLastSyncAt &&
                    nextLastSyncAt !== this.state.lastSyncAt
                        ? { requestSyncError: null }
                        : {}),
                })
            }),
        )
        this.connect()
    }

    private connect(): void {
        const signal = this.signal
        if (signal.aborted) {
            return
        }
        this.injectButtonHost(signal)
        this.observer = new this.deps.browserWindow.MutationObserver(() =>
            this.injectButtonHost(signal),
        )
        if (this.deps.document.body) {
            this.observer.observe(this.deps.document.body, {
                childList: true,
                subtree: true,
            })
        }
    }

    protected onInputsChange(previous: typeof this.currentInputs): void {
        if (
            previous.lastSyncAt !== this.currentInputs.lastSyncAt ||
            previous.status !== this.currentInputs.status
        ) {
            this.setState({
                lastSyncAt: this.currentInputs.lastSyncAt ?? null,
                syncStatus: this.currentInputs.status ?? 'pristine',
                ...(this.currentInputs.status === 'success'
                    ? { requestSyncError: null }
                    : {}),
            })
        }
    }

    private disconnect(): void {
        this.observer?.disconnect()
        this.observer = null
        this.deps.document.getElementById(SYNC_BUTTON_HOST_ID)?.remove()
    }

    protected async onCleanup(): Promise<void> {
        this.disconnect()
    }

    startSync = (): void => {
        void this.executeTask('requestSync', async () => {
            this.setState({ syncStatus: 'running' })
            await forceKindleImportSync({
                bgModules: this.deps.bgModules,
                bridgeService: this.currentInputs.bridgeService,
                marketplaceDomain: this.currentInputs.marketplaceDomain,
            }).catch((error) => {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'kindle-import:notebook-sync',
                        errorClass: 'yellow',
                    },
                })
                this.setState({ syncStatus: 'error' })
                throw error
            })
        })
    }

    private injectButtonHost(signal: AbortSignal): void {
        if (signal.aborted) {
            return
        }

        const kindleLogo = this.deps.document.querySelector<HTMLImageElement>(
            KINDLE_NOTEBOOK_LOGO_SELECTOR,
        )
        const logoParent = kindleLogo?.parentElement
        if (!kindleLogo || !logoParent) {
            return
        }

        const existingHost =
            this.deps.document.getElementById(SYNC_BUTTON_HOST_ID)
        const host = existingHost ?? this.deps.document.createElement('span')
        host.id = SYNC_BUTTON_HOST_ID
        host.style.display = 'inline-flex'
        host.style.marginLeft = '12px'
        host.style.verticalAlign = 'middle'
        host.style.alignItems = 'center'

        if (!existingHost) {
            logoParent.appendChild(host)
        }

        const shadowRoot =
            host.shadowRoot ?? host.attachShadow({ mode: 'open' })
        attachUiStylesToShadowRoot(shadowRoot)
        let container = shadowRoot.getElementById(SYNC_BUTTON_CONTAINER_ID)
        if (!container) {
            container = this.deps.document.createElement('span')
            container.id = SYNC_BUTTON_CONTAINER_ID
            shadowRoot.appendChild(container)
        }
        this.setState({ shadowRoot })
        this.observer?.disconnect()
    }
}

export { SYNC_BUTTON_CONTAINER_ID }
