import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { createMount } from '@/features/in-page-ui/shadow-dom-mount'
import { mountPageHelperTools } from '../page-helper/mount-page-tools'
import {
    createViewerContentFrameBridgeTransport,
    VIEWER_CONTENT_BRIDGE_FRAME_ERROR_EVENT,
    VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
    type ViewerContentBridgeConfig,
    type ViewerContentBridgeFrameErrorReport,
} from '@/features/content-viewer/live-web-bridge'
import { createCallbackErrorHandlingService } from '@/features/error-handling/services/callback'
import { installMobilePageHelperHost } from '../page-helper/bridge'
import { LinkedInPostTagPickerBridge } from '@/features/linkedin/ui/post-tag-picker-bridge'

const logger = new ConsoleLoggerService({ minLevel: 'debug' })

type ViewerContentRuntimeGlobal = typeof globalThis & {
    __vite_plugin_react_preamble_installed__?: boolean
    __memexViewerContentBridgeConfig?: ViewerContentBridgeConfig
    memexViewerContentRuntimeCleanup?: () => Promise<void>
}

const VIEWER_CONTENT_RUNTIME_TAB_ID = 1
const VIEWER_CONTENT_READY_RETRY_MS = 250
const VIEWER_FRAME_MOUNT_CSS =
    'position: fixed; left: 0; top: 0; width: 0; height: 0; overflow: visible; pointer-events: none; z-index: 2147483647; opacity: 1 !important;'

function createMemoryStorage(): Storage {
    const items = new Map<string, string>()
    return {
        get length() {
            return items.size
        },
        clear: () => items.clear(),
        getItem: (key) => items.get(key) ?? null,
        key: (index) => [...items.keys()][index] ?? null,
        removeItem: (key) => void items.delete(key),
        setItem: (key, value) => void items.set(key, String(value)),
    }
}

// Proxied pages have an opaque origin, where reading these properties throws.
function installFrameWebStorage(): void {
    for (const name of ['localStorage', 'sessionStorage']) {
        Object.defineProperty(window, name, {
            configurable: true,
            value: createMemoryStorage(),
        })
    }
}

function getBridgeConfig(): ViewerContentBridgeConfig {
    const config = (globalThis as ViewerContentRuntimeGlobal)
        .__memexViewerContentBridgeConfig
    if (!config) {
        throw new Error('Viewer content bridge config is missing')
    }

    return config
}

/**
 * The Memex runtime in the desktop viewer's live proxy iframe. The site's
 * own scripts share this window, so it runs as the mobile page helper does:
 * no session, state pushed from the viewer, and only the scoped calls of
 * `PAGE_HELPER_ALLOWED_CALLS`, which the viewer checks against its page.
 */
async function bootViewerContentRuntime(): Promise<void> {
    const global = globalThis as ViewerContentRuntimeGlobal
    global.__vite_plugin_react_preamble_installed__ = true

    if (typeof global.memexViewerContentRuntimeCleanup === 'function') {
        await global.memexViewerContentRuntimeCleanup()
    }

    const bridgeConfig = getBridgeConfig()
    installFrameWebStorage()
    const frameBridge = createViewerContentFrameBridgeTransport({
        config: bridgeConfig,
    })
    const { transport } = frameBridge
    // Errors go to the viewer, which captures them rate-limited.
    const errorHandling = createCallbackErrorHandlingService((report) => {
        const frameReport: ViewerContentBridgeFrameErrorReport = {
            message:
                report.type === 'message'
                    ? report.message
                    : report.error instanceof Error
                      ? report.error.message
                      : String(report.error),
            ...(report.context ? { context: report.context } : {}),
        }
        void transport.emit(
            VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
            VIEWER_CONTENT_BRIDGE_FRAME_ERROR_EVENT,
            [frameReport],
        )
    })
    const cleanups: (() => void | Promise<void>)[] = []
    const cleanup = async () => {
        const errors: unknown[] = []
        for (const dispose of cleanups.toReversed()) {
            try {
                await dispose()
            } catch (error) {
                errors.push(error)
            }
        }
        if (errors.length > 0) {
            throw new AggregateError(
                errors,
                'Failed to clean up the viewer content runtime',
            )
        }
    }
    cleanups.push(() => frameBridge.destroy())
    const reportCleanupError = (error: unknown) => {
        console.error('Failed to clean up viewer content runtime:', error)
    }

    // The viewer serves only this document, and stops as soon as it goes.
    const notifyViewerOfDeparture = () => frameBridge.postLeaving()
    window.addEventListener('pagehide', notifyViewerOfDeparture, { once: true })
    cleanups.push(() =>
        window.removeEventListener('pagehide', notifyViewerOfDeparture),
    )

    try {
        await mountViewerContentRuntime({
            bridgeConfig,
            frameBridge,
            errorHandling,
            cleanups,
        })
    } catch (error) {
        try {
            errorHandling.captureError(error, {
                context: 'viewer-content-runtime:boot',
                errorClass: 'red',
            })
        } finally {
            await cleanup().catch(reportCleanupError)
        }
        throw error
    }

    const handlePageHide = () => {
        void global
            .memexViewerContentRuntimeCleanup?.()
            .catch(reportCleanupError)
    }
    window.addEventListener('pagehide', handlePageHide, { once: true })
    cleanups.push(() => window.removeEventListener('pagehide', handlePageHide))
    global.memexViewerContentRuntimeCleanup = async () => {
        delete global.memexViewerContentRuntimeCleanup
        await cleanup()
    }
}

async function mountViewerContentRuntime(params: {
    bridgeConfig: ViewerContentBridgeConfig
    frameBridge: ReturnType<typeof createViewerContentFrameBridgeTransport>
    errorHandling: ReturnType<typeof createCallbackErrorHandlingService>
    cleanups: (() => void | Promise<void>)[]
}): Promise<void> {
    const global = globalThis as ViewerContentRuntimeGlobal
    const { bridgeConfig, frameBridge, errorHandling, cleanups } = params
    const { transport } = frameBridge
    const pageHelperHost = installMobilePageHelperHost({
        transport,
        // The viewer opens its sidebar from the checked UI event itself.
        sidebar: { openSidebar: () => {} },
        reportError: (error, context) =>
            errorHandling.captureError(error, {
                context,
                errorClass: 'yellow',
            }),
    })
    cleanups.push(() => pageHelperHost.cleanup())
    await mountPageHelperTools({
        transport,
        errorHandling,
        pageHelperHost,
        renderMode: 'viewer-frame',
        linkedInBridge: LinkedInPostTagPickerBridge,
        tabId: VIEWER_CONTENT_RUNTIME_TAB_ID,
        baseUrl: bridgeConfig.parentOrigin,
        isCurrent: () =>
            global.__memexViewerContentBridgeConfig === bridgeConfig,
        unmountContentScript: () => {
            void global.memexViewerContentRuntimeCleanup?.()
        },
        createMount: () =>
            createMount({
                hostElementId: 'memex-in-page-ui-host',
                containerElementId: 'memex-in-page-ui-container',
                hostElementCss: VIEWER_FRAME_MOUNT_CSS,
                containerElementCss: VIEWER_FRAME_MOUNT_CSS,
            }),
        removeMount: (mount) => mount.host.remove(),
        onMount: (tools) => {
            cleanups.push(tools.cleanup)
        },
    })

    const readyRetry = window.setInterval(
        () => frameBridge.postReady(),
        VIEWER_CONTENT_READY_RETRY_MS,
    )
    const stopReadyRetry = () => window.clearInterval(readyRetry)
    cleanups.push(stopReadyRetry)
    void pageHelperHost.firstStateApplied.then(stopReadyRetry)
    frameBridge.postReady()
}

void bootViewerContentRuntime().catch((error) => {
    logger.error('Failed to boot Memex viewer content runtime', { error })
})
