// Stage 1 of the mobile page helper, the script the app injects into every
// third-party page of the in-app browser. It holds no session, no backend
// address and no database client: the sidebar view (a Memex page in its own
// WebView) runs the background modules, and the app relays RPC between the
// two. This stage opens the relay, paints the phone page chrome and loads
// the page tools stage (`drawer.tsx`): highlights, the selection tooltip and
// the site tools. Keep this entry free of the global UI logic, the sidebar
// and Sentry: everything it imports ships in the stage every page loads.
// oxlint-disable-next-line import/no-unassigned-import -- side-effect-only Trusted Types policy prelude that must run before React loads
import './trusted-types-prelude'
import * as ReactDOMClient from 'react-dom/client'
import { createMount } from '@/features/in-page-ui/shadow-dom-mount'
import { createPublicFrontendApp } from '@/features/app-runtime/create-public-frontend-app'
import { FrontendAppProvider } from '@/features/core/ui/frontend-app-context'
import { createCallbackErrorHandlingService } from '@/features/error-handling/services/callback'
import { DiagnosticLoggerService } from '@/features/error-handling/services/diagnostic-logger-service'
import {
    installMobilePageHelperHost,
    type MobilePageHelperChromeState,
} from '../page-helper/bridge'
import type { MobilePageHelperSidebarOpener } from '@/features/in-page-ui/page-helper/types'
import { startMobileYoutubeChromeCleanup } from '@/features/in-page-ui/ui/youtube-injections/mobile-youtube-cleanup'
import { MobileNativeRpcTransport } from '@/features/mobile-browser/mobile-native-rpc-transport'
import {
    MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE,
    type MobilePageHelperOpenSidebarMessage,
} from '@/features/mobile-browser/page-bridge/protocol'
import {
    MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
} from '@/features/mobile-browser/ui/mobile-browser-messages'
import { getNativeHostEnvironment } from '@/features/ui-environment/host-environment'
import { createAppRuntimeConfig } from '@/services/shared/runtime-config'
import {
    applyUIThemeToDocument,
    getStoredUIThemeSync,
    resolveUIThemePreference,
    subscribeToSystemUIThemeChange,
} from '@/utils/ui-theme-bootstrap'
import { configureSidebarChunkLoader } from './chunk-loader'
import { SidebarRuntimeCoreShell } from './core-shell'
import type { MobileCoreChromeStateSource } from './mobile-in-page-ui-logic'
import {
    getErrorMessage,
    isMobileYoutubeCleanupUrl,
    mobileMountCss,
    postErrorReport,
    postMobileBridgeMessage,
    runSidebarRuntimeEntry,
    SIDEBAR_RUNTIME_TAB_ID,
    waitForDocumentBody,
    type MobileRuntimeGlobal,
} from './runtime-globals'
import type { SidebarRuntimeStage1Handoff } from './stage-handoff'

const CORE_HOST_ELEMENT_ID = 'memex-sidebar-runtime-core-host'
const CORE_CONTAINER_ELEMENT_ID = 'memex-sidebar-runtime-core-container'

async function bootSidebarRuntimeCoreOnce(
    global: MobileRuntimeGlobal,
): Promise<void> {
    const cleanups: (() => void | Promise<void>)[] = []
    let cleanupPromise: Promise<void> | undefined
    const cleanup = () => {
        cleanupPromise ??= Promise.resolve().then(async () => {
            delete global.__memexSidebarRuntimeStage1
            const errors: unknown[] = []
            for (const dispose of cleanups.toReversed()) {
                try {
                    await dispose()
                } catch (error) {
                    errors.push(error)
                }
            }
            global.__memexSidebarRuntimeMounted = false
            delete global.__memexSidebarRuntimeMountedVersion
            delete global['__memex_cleanup']
            if (errors.length > 0) {
                throw new AggregateError(
                    errors,
                    'Failed to clean up the mobile page helper',
                )
            }
        })
        return cleanupPromise
    }

    try {
        await mountSidebarRuntimeCore({ global, cleanups, cleanup })
    } catch (error) {
        try {
            await cleanup()
        } catch (cleanupError) {
            throw new AggregateError(
                [error, cleanupError],
                'Failed to start and clean up the mobile page helper',
                { cause: error },
            )
        }
        throw error
    }
}

async function mountSidebarRuntimeCore(params: {
    global: MobileRuntimeGlobal
    cleanups: (() => void | Promise<void>)[]
    cleanup: () => Promise<void>
}): Promise<void> {
    const { global, cleanups, cleanup } = params
    global.__vite_plugin_react_preamble_installed__ = true
    const runtimeVersion = global.__memexSidebarRuntimeConfig?.runtimeVersion
    // This script's chunks run in the registry its prelude installed; from
    // here on the registry asks the app for the page tools' chunks.
    const chunkRegistry = configureSidebarChunkLoader({
        runtimeVersion,
        postMessage: postMobileBridgeMessage,
    })
    cleanups.push(() => chunkRegistry.reset())
    const errorHandling = createCallbackErrorHandlingService(postErrorReport)
    const transport = new MobileNativeRpcTransport(window, {
        defaultContext: { callingTabId: SIDEBAR_RUNTIME_TAB_ID },
    })
    cleanups.push(() => transport.destroy())
    const sidebar: MobilePageHelperSidebarOpener = {
        openSidebar: (action, selectorId, triggerViewportY) => {
            const message: MobilePageHelperOpenSidebarMessage = {
                type: MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE,
                action,
                ...(selectorId ? { selectorId } : {}),
                triggerViewportY,
            }
            postMobileBridgeMessage(message)
        },
    }
    let chromeState: MobilePageHelperChromeState = {}
    const chromeStateListeners = new Set<
        (state: MobilePageHelperChromeState) => void
    >()
    const chromeStateSource: MobileCoreChromeStateSource = {
        getSnapshot: () => chromeState,
        subscribe: (listener) => {
            chromeStateListeners.add(listener)
            return () => {
                chromeStateListeners.delete(listener)
            }
        },
    }
    // The sidebar view can push state and ask for page content from now on.
    const pageHelperHost = installMobilePageHelperHost({
        transport,
        sidebar,
        reportError: (error, context) =>
            errorHandling.captureError(error, {
                context,
                errorClass: 'yellow',
            }),
        onChromeStateUpdate: (update) => {
            chromeState = { ...chromeState, ...update }
            for (const listener of chromeStateListeners) {
                listener(update)
            }
        },
    })
    cleanups.push(() => pageHelperHost.cleanup())
    postMobileBridgeMessage({
        type: MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
    })
    if (isMobileYoutubeCleanupUrl(window.location.href)) {
        const youtubeCleanup = startMobileYoutubeChromeCleanup({
            document,
            window,
        })
        cleanups.push(() => youtubeCleanup.cancel())
    }
    await waitForDocumentBody()

    const mount = createMount({
        hostElementId: CORE_HOST_ELEMENT_ID,
        containerElementId: CORE_CONTAINER_ELEMENT_ID,
        hostElementCss: mobileMountCss,
        containerElementCss: mobileMountCss,
    })
    cleanups.push(() => mount.host.remove())
    const applyTheme = () =>
        applyUIThemeToDocument(
            resolveUIThemePreference(getStoredUIThemeSync()),
            { target: mount.shadow },
        )
    applyTheme()
    cleanups.push(subscribeToSystemUIThemeChange(applyTheme))

    // `useLogic` reads the logger from the frontend app. The chrome talks to
    // no background module, so the app here has none.
    const frontendApp = createPublicFrontendApp({
        runtimeConfig: createAppRuntimeConfig(),
        logger: new DiagnosticLoggerService(errorHandling),
    })
    cleanups.push(() => frontendApp.dispose())
    const root = ReactDOMClient.createRoot(mount.container)
    cleanups.push(() => root.unmount())
    const handoff: SidebarRuntimeStage1Handoff = {
        transport,
        errorHandling,
        pageHelperHost,
        sidebar,
        shadowMount: { host: mount.host, shadow: mount.shadow },
        runtimeVersion,
        pageToolsStatus: 'idle',
        pageTools: null,
        handleUrlChanged: (url: string) => {
            handoff.pageTools?.globalLogic.events.emitDetached({
                type: 'page_urlChanged',
                url,
            })
        },
        cleanup,
    }
    cleanups.push(() => handoff.pageTools?.cleanup())
    global.__memexSidebarRuntimeStage1 = handoff

    // A phone gets the page chrome. Tablet and desktop show the sidebar view
    // next to the page, so the page needs none.
    if (getNativeHostEnvironment(window)?.deviceType === 'phone') {
        root.render(
            <FrontendAppProvider app={frontendApp.app}>
                <SidebarRuntimeCoreShell
                    initialSavedUrl={
                        global.__memexSidebarRuntimeConfig?.savedUrl ??
                        global.__memexMobileSavedUrl
                    }
                    chromeStateSource={chromeStateSource}
                    sidebar={sidebar}
                />
            </FrontendAppProvider>,
        )
    }
    global.__memexSidebarRuntimeMounted = true
    global.__memexSidebarRuntimeMountedVersion = runtimeVersion
    global['__memex_cleanup'] = handoff.cleanup
    const handlePageHide = () => {
        void cleanup().catch((error) => {
            errorHandling.captureError(error, {
                context: 'mobile-page-helper:cleanup',
                errorClass: 'red',
            })
        })
    }
    window.addEventListener('pagehide', handlePageHide, { once: true })
    cleanups.push(() => window.removeEventListener('pagehide', handlePageHide))
    // Effect-free equivalent of a "UI ready" frame: the chrome is painted on
    // the next frame. The page tools load after it, in a task of their own.
    const readyFrame = window.requestAnimationFrame(() => {
        postMobileBridgeMessage({
            type: MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
        })
        window.setTimeout(() => {
            if (global.__memexSidebarRuntimeStage1 === handoff) {
                loadPageTools(handoff)
            }
        }, 0)
    })
    cleanups.push(() => window.cancelAnimationFrame(readyFrame))
}

function loadPageTools(handoff: SidebarRuntimeStage1Handoff): void {
    if (handoff.pageToolsStatus !== 'idle') {
        return
    }
    handoff.pageToolsStatus = 'loading'
    // The registry asks the app for the chunks this script does not hold.
    import('./drawer')
        .then((pageTools) => pageTools.bootPageHelperTools())
        .catch((error: unknown) => {
            handoff.pageToolsStatus = 'idle'
            handoff.errorHandling.captureError(error, {
                context: 'mobile-page-helper:page-tools-load',
                errorClass: 'red',
            })
        })
}

/**
 * Runs each time the app injects the core script. The registry evaluates this
 * module once, so a second injection reaches the running page helper here.
 */
export function main(): void {
    void runSidebarRuntimeEntry(bootSidebarRuntimeCoreOnce).catch((error) => {
        postMobileBridgeMessage({
            type: MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
            error: getErrorMessage(error),
        })
    })
}
