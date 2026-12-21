import { MobileSidebarPageBridge } from '@/features/mobile-sidebar-page/page-bridge'
import {
    addLoadedPageItems,
    createPageScope,
    getPageIdentity,
    isEntityOfPage,
    type ResolvedMobileSidebarPageScope,
} from '@/features/mobile-sidebar-page/page-bridge/page-scope'
import type { OptionsContextType } from '@/options-script/types'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import {
    createViewerContentParentBridge,
    VIEWER_CONTENT_BRIDGE_FRAME_ERROR_EVENT,
    VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
    type ViewerContentParentBridge,
} from '../../live-web-bridge'

type LivePageBridgeContext = Pick<
    OptionsContextType,
    'bgModules' | 'events' | 'globalLogic'
>

const MAX_FRAME_ERROR_REPORTS_PER_MINUTE = 10
const FRAME_ERROR_MESSAGE_MAX_LENGTH = 1_000
const FRAME_ERROR_CONTEXT_MAX_LENGTH = 200

/**
 * The web viewer's side of the bridge to its sandboxed content iframe (both
 * live proxy documents and saved web copies). The frame runs in an opaque
 * origin and is treated as untrusted, so it gets the policy of the mobile
 * in-app browser's sidebar view (`mobile-sidebar-page/page-bridge`): only the
 * scoped calls of `PAGE_HELPER_ALLOWED_CALLS`, checked against the page the
 * viewer opened (its resolved entity and source URL, never anything the
 * frame says); only that page's own state pushed down; only checked
 * highlight and note merges and listed UI events taken back; no
 * background-module events either way. Once the frame's first document goes
 * away, the frame gets nothing more.
 */
export class ViewerLivePageBridge {
    private readonly parentBridge: ViewerContentParentBridge
    private readonly pageBridge: MobileSidebarPageBridge
    private readonly scope: ResolvedMobileSidebarPageScope
    private pageEntityId: string
    private isFrameReady = false
    private hasDocumentLeft = false
    private isDestroyed = false
    /** The cache maps the loaded page items were last collected from. */
    private loadedItemsSource: {
        contentEntities: object
        referencesByContentEntityId: object
    } | null = null
    private frameErrorReportTimes: number[] = []
    private readonly cleanups: Array<() => void> = []

    constructor(
        private readonly deps: {
            iframe: HTMLIFrameElement
            frameId: string
            context: LivePageBridgeContext
            page: { entity: ContentEntity; sourceUrl: string; title: string }
        },
    ) {
        this.parentBridge = createViewerContentParentBridge({
            iframe: deps.iframe,
            frameId: deps.frameId,
        })
        this.pageEntityId = deps.page.entity.id
        this.scope = {
            ...createPageScope({
                documentKey: deps.frameId,
                pageUrl: deps.page.sourceUrl,
                title: deps.page.title,
            }),
            pageId: deps.page.entity.id,
        }
        this.pageBridge = new MobileSidebarPageBridge({
            transport: this.parentBridge.transport,
            context: deps.context,
            scope: {
                getScope: () => this.getCurrentScope(),
                isPageHelperReady: () =>
                    this.isFrameReady && !this.hasDocumentLeft,
                requireScope: async () => {
                    const scope = this.getCurrentScope()
                    if (!scope) {
                        throw new Error('The viewer page changed')
                    }
                    return scope
                },
                isCurrentScope: (scope) =>
                    scope === this.scope &&
                    !this.hasDocumentLeft &&
                    !this.isDestroyed,
                onPageSaveSettled: this.refreshPageSavedState,
                onPageReportsSaved: this.refreshPageSavedState,
                onPageSidebarIntent: this.handlePageSidebarIntent,
            },
            reportError: this.reportError,
        })
    }

    /** Resolves once the frame listens and holds the page's state. */
    async start(): Promise<void> {
        this.pageBridge.start()
        this.cleanups.push(
            this.parentBridge.transport.on(
                VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
                VIEWER_CONTENT_BRIDGE_FRAME_ERROR_EVENT,
                this.handleFrameErrorReport,
            ),
        )
        void this.parentBridge.waitUntilLeaving.then(() =>
            this.markDocumentLeft(),
        )
        await this.parentBridge.waitUntilReady
        if (this.isDestroyed || this.hasDocumentLeft) {
            return
        }
        this.isFrameReady = true
        await this.pageBridge.pushInitialState()
    }

    /**
     * Another document is in the frame (the site navigated it, or the frame
     * loaded again): it is not the page the viewer opened, so the frame gets
     * no more state and every call it makes fails.
     */
    markDocumentLeft(): void {
        if (this.hasDocumentLeft) {
            return
        }
        this.hasDocumentLeft = true
        this.isFrameReady = false
        this.pageBridge.cancelPageHelperCalls()
    }

    /** The viewer's entity for the page changed, e.g. after it saved it. */
    setPageEntity(entity: ContentEntity): void {
        if (entity.id === this.pageEntityId) {
            return
        }
        this.pageEntityId = entity.id
        this.scope.pageId = entity.id
        this.loadedItemsSource = null
        this.pageBridge.scheduleStatePush()
    }

    destroy(): void {
        this.isDestroyed = true
        for (const cleanup of this.cleanups.splice(0)) {
            cleanup()
        }
        this.pageBridge.stop()
        this.parentBridge.destroy()
    }

    /**
     * The page scope while the frame's first document is there. The page's
     * highlights and the person's own notes are taken from the viewer's
     * cache whenever it changed: the viewer loads them, and page state
     * merges into it only through the scoped checks.
     */
    private getCurrentScope(): ResolvedMobileSidebarPageScope | null {
        if (this.hasDocumentLeft || this.isDestroyed) {
            return null
        }
        const state = this.deps.context.globalLogic.state
        if (
            this.loadedItemsSource?.contentEntities !== state.contentEntities ||
            this.loadedItemsSource.referencesByContentEntityId !==
                state.referencesByContentEntityId
        ) {
            this.loadedItemsSource = {
                contentEntities: state.contentEntities,
                referencesByContentEntityId: state.referencesByContentEntityId,
            }
            addLoadedPageItems(state, this.scope)
        }
        return this.scope
    }

    /** A checked page UI event that opens or drives the viewer's sidebar. */
    private handlePageSidebarIntent = (event: ExtUIEvent | null): void => {
        if (event) {
            this.deps.context.events.emitDetached(event)
        }
    }

    /**
     * A save through the frame may have saved the page itself. The server
     * says which entity the page is now, looked up by the viewer's own URL.
     */
    private refreshPageSavedState = (
        scope: ResolvedMobileSidebarPageScope,
    ): void => {
        const { globalLogic, bgModules } = this.deps.context
        if (
            scope !== this.scope ||
            globalLogic.state.contentEntities[scope.pageId]?.unsaved !== true
        ) {
            return
        }
        const identity = getPageIdentity(scope.pageUrl)
        if (!identity) {
            return
        }
        void (async () => {
            const info =
                await bgModules.pageInteractions.getContentInfoByExternalId({
                    externalId: identity.externalId,
                    normalizedUrl: normalizeUrl(scope.pageUrl),
                })
            if (
                !info.page ||
                this.isDestroyed ||
                this.hasDocumentLeft ||
                !isEntityOfPage(info.page, scope.pageUrl)
            ) {
                return
            }
            globalLogic.addContentEntitiesToCache([
                { ...info.page, unsaved: false } as ContentEntity,
            ])
            if (info.page.id !== scope.pageId) {
                scope.pageId = info.page.id
                this.loadedItemsSource = null
                globalLogic.activateViewerContent(info.page.id, {
                    readyForStorageOps: true,
                })
                await globalLogic.loadNotesForContentId(info.page.id)
                if (this.isDestroyed || this.hasDocumentLeft) {
                    return
                }
            }
            this.pageBridge.scheduleStatePush()
        })().catch((error) =>
            this.reportError(error, 'viewer-live-page:refresh-saved-page'),
        )
    }

    /** Frame errors are page content: text only, capped and rate-limited. */
    private handleFrameErrorReport = (report: unknown): void => {
        if (
            report == null ||
            typeof report !== 'object' ||
            typeof (report as { message?: unknown }).message !== 'string'
        ) {
            return
        }
        const now = Date.now()
        this.frameErrorReportTimes = this.frameErrorReportTimes.filter(
            (time) => now - time < 60_000,
        )
        if (
            this.frameErrorReportTimes.length >=
            MAX_FRAME_ERROR_REPORTS_PER_MINUTE
        ) {
            return
        }
        this.frameErrorReportTimes.push(now)
        const { message, context } = report as {
            message: string
            context?: unknown
        }
        this.reportError(
            new Error(message.slice(0, FRAME_ERROR_MESSAGE_MAX_LENGTH)),
            `viewer-frame:${
                typeof context === 'string'
                    ? context.slice(0, FRAME_ERROR_CONTEXT_MAX_LENGTH)
                    : 'unknown'
            }`,
        )
    }

    private reportError = (error: unknown, context: string): void => {
        this.deps.context.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: { context, errorClass: 'yellow' },
        })
    }
}
