import type { RefObject } from 'react'
import type { WebView } from 'react-native-webview'
import type {
    ShouldStartLoadRequest,
    WebViewMessageEvent,
    WebViewNavigation,
    WebViewNavigationEvent,
} from 'react-native-webview/lib/WebViewTypes'
import { Logic } from '@app/common/features/core/logic/logic'
import type { MobileRpcRequest } from '@app/common/features/mobile-browser/mobile-browser-messages'
import type { ErrorHandlingServiceInterface } from '@app/common/features/error-handling/services/types'
import { serializeRpcError } from '@app/common/features/core/rpc/serialize-error'
import {
    MOBILE_SAVED_PAGE_BACK_MESSAGE_TYPE,
    MOBILE_SAVED_PAGE_PRESENTED_MESSAGE_TYPE,
    MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE,
    MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
    MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
    MOBILE_SAVED_PAGE_STATE_MESSAGE_TYPE,
    buildMobileSavedPageDispatchScript,
    isMobileSavedPageActionName,
    parseMobileSavedPageWebMessage,
    type MobileSavedPageNativeActions,
    type MobileSavedPageNativeMessage,
} from '@app/common/features/mobile-saved-page/bridge-protocol'
import type { SavedPageBackgroundRemoteInterface } from '../../../background/saved-page'
import type { LinkSaveQueueSnapshot } from '../../../background/save-queue'
import {
    buildDocumentGuardedScript,
    isHttpUrl,
    isSameOriginAsDashboard,
    isTopFrameNavigation,
} from '../../../utils/screen-helpers'
import type { SavedPageHostLogic } from './saved-page-host-logic'

interface SavedPageRendererDeps {
    savedPage: SavedPageBackgroundRemoteInterface
    errorHandling: ErrorHandlingServiceInterface
    host: SavedPageHostLogic['remoteInterface']
}

export interface SavedPageRendererInputs {
    webViewRef: RefObject<WebView | null>
    pageUrl: string
    screenId: string | null
    themeVariant: 'light' | 'dark'
    processingRequestId: string | null
    saveError: string | null
    saveQueue: LinkSaveQueueSnapshot
    readerReady: boolean
    readerError: string | null
    canAnnotate: boolean
}

/**
 * Hosts the saved screen's web page: sends it the state of the current share
 * and answers its calls with the context of the screen that presents it.
 */
export class SavedPageRendererLogic extends Logic<
    SavedPageRendererDeps & { initialInputs: SavedPageRendererInputs },
    Record<string, never>
> {
    /** Whether the loaded document asked for state, so it can receive it. */
    private pageReady = false
    private topLevelUrl: string | null = null
    private documentRevision = 0

    constructor(
        deps: SavedPageRendererDeps & {
            initialInputs: SavedPageRendererInputs
        },
    ) {
        super({ deps, initialState: {} })
    }

    protected onInputsChange(): void {
        this.sendState()
    }

    /** A new document loads: it asks for state again once it runs. */
    handleLoadStart = (event: WebViewNavigationEvent) => {
        this.documentRevision += 1
        this.pageReady = false
        this.topLevelUrl = event.nativeEvent.url
    }

    handleNavigationStateChange = (navigation: WebViewNavigation) => {
        this.topLevelUrl = navigation.url
        if (!this.isSavedPageUrl(navigation.url)) this.pageReady = false
    }

    handleShouldStartLoad = (request: ShouldStartLoadRequest): boolean =>
        isTopFrameNavigation(request)
            ? this.isSavedPageUrl(request.url)
            : isHttpUrl(request.url)

    private isSavedPageUrl(url: string | null): boolean {
        if (!url) return false
        try {
            const actual = new URL(url)
            const expected = new URL(this.currentInputs.pageUrl)
            return (
                actual.origin === expected.origin &&
                actual.pathname.replace(/\/$/, '') ===
                    expected.pathname.replace(/\/$/, '')
            )
        } catch {
            return false
        }
    }

    handleMessage = (event: WebViewMessageEvent) => {
        if (
            this.signal.aborted ||
            // Android reports only the sender's origin.
            !isSameOriginAsDashboard(
                event.nativeEvent.url,
                this.currentInputs.pageUrl,
            ) ||
            !this.isSavedPageUrl(this.topLevelUrl)
        ) {
            return
        }
        const message = parseMobileSavedPageWebMessage(event.nativeEvent.data)
        if (
            !message ||
            (!this.pageReady &&
                message.type !== MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE)
        ) {
            return
        }
        switch (message.type) {
            case MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE:
                this.pageReady = true
                this.sendState()
                return
            case MOBILE_SAVED_PAGE_PRESENTED_MESSAGE_TYPE:
                if (message.screenId === this.currentInputs.screenId)
                    void this.deps.host.onPresented()
                return
            case MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE:
                void this.answer(message.request)
                return
        }
    }

    /** The hardware back button goes through the page's own back steps. */
    sendBack = () => {
        this.dispatch({ type: MOBILE_SAVED_PAGE_BACK_MESSAGE_TYPE })
    }

    private sendState() {
        const inputs = this.currentInputs
        this.dispatch({
            type: MOBILE_SAVED_PAGE_STATE_MESSAGE_TYPE,
            state: {
                screenId: inputs.screenId,
                themeVariant: inputs.themeVariant,
                processingRequestId: inputs.processingRequestId,
                saveError: inputs.saveError,
                saveQueue: {
                    error: inputs.saveQueue.error,
                    items: inputs.saveQueue.items.map((item) => ({
                        id: item.id,
                        url: item.url,
                        status: item.status,
                        error: item.error,
                    })),
                },
                readerReady: inputs.readerReady,
                readerError: inputs.readerError,
                canAnnotate: inputs.canAnnotate,
            },
        })
    }

    private dispatch(message: MobileSavedPageNativeMessage) {
        const documentUrl = this.topLevelUrl
        if (
            this.signal.aborted ||
            !this.pageReady ||
            !documentUrl ||
            !this.isSavedPageUrl(documentUrl)
        ) {
            return
        }
        this.currentInputs.webViewRef.current?.injectJavaScript(
            buildDocumentGuardedScript(
                documentUrl,
                buildMobileSavedPageDispatchScript(message),
            ),
        )
    }

    private async answer(request: MobileRpcRequest) {
        const signal = this.signal
        const documentRevision = this.documentRevision
        const { pageUrl } = this.currentInputs
        const respond = (response: object) => {
            if (
                signal.aborted ||
                this.documentRevision !== documentRevision ||
                this.currentInputs.pageUrl !== pageUrl
            ) {
                return
            }
            this.dispatch({
                type: MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
                response: { type: 'RPC_RESPONSE', id: request.id, ...response },
            })
        }
        try {
            if (
                request.moduleName !== 'savedPage' ||
                !isMobileSavedPageActionName(request.methodName)
            ) {
                throw new Error(
                    `The saved screen has no action ${request.moduleName}.${request.methodName}`,
                )
            }
            const action = this.actions[request.methodName] as (
                ...args: unknown[]
            ) => Promise<unknown>
            const result = await action(...request.args)
            respond({ result })
        } catch (error) {
            respond(serializeRpcError(error))
        }
    }

    private readonly actions: MobileSavedPageNativeActions = {
        loadSavedPage: async (requestId) =>
            this.deps.savedPage.loadSavedPage(
                await this.deps.host.getContext(),
                requestId,
            ),
        loadSavedPageTags: async () =>
            this.deps.savedPage.loadSavedPageTags(
                await this.deps.host.getContext(),
            ),
        savePageNote: async (params) =>
            this.deps.savedPage.savePageNote(
                await this.deps.host.getContext(),
                params,
            ),
        savePageTags: async (params) =>
            this.deps.savedPage.savePageTags(
                await this.deps.host.getContext(),
                params,
            ),
        reportError: async (message, context) => {
            this.deps.errorHandling.captureError(new Error(message), {
                context,
                errorClass: 'yellow',
            })
        },
        onBack: () => this.deps.host.onBack(),
        onAnnotate: () => this.deps.host.onAnnotate(),
        onRetrySave: () => this.deps.host.onRetrySave(),
        onRetryQueuedSave: (id) => this.deps.host.onRetryQueuedSave(id),
        onResumeQueue: () => this.deps.host.onResumeQueue(),
    }
}
