import { Component, type ReactNode } from 'react'
import { setupMockChrome } from '@/features/app-runtime/mock-chrome'
import {
    getUIFrontendRuntime,
    UIFrontendAppProvider,
} from '@/ui-scripts/frontend-app-runtime'
import { ContentScriptGlobalUILogic } from '@/features/global-ui-state/ui/content-script-logic'
import { createPageHelperBackground } from './create-page-helper-background'
import { createPageHelperUICapabilities } from '@/features/in-page-ui/page-helper/ui/ui-capabilities'
import { fullScreenOverlayRegistry } from '@/features/app-runtime/full-screen-overlay-registry'
import { LazyTagPicker } from '@/features/tag-picker/ui/lazy-picker'
import {
    type Mount,
    mountComponent,
} from '@/features/in-page-ui/ui/shadow-dom-container'
import {
    InPageUiRoot,
    type LinkedInPostTagPickerBridgeComponent,
} from '@/features/in-page-ui/ui/root'
import { createAppRuntimeConfig } from '@/services/shared/runtime-config'
import { setupContentScriptServicesWithLazySiteLogic } from '@/services/content-script/lazy-site-logic'

import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import type { MobilePageHelperSidebarOpener } from '@/features/in-page-ui/page-helper/types'
import type { RpcTransport } from '@/features/web-extension-rpc'
import type { MobilePageHelperHost } from './bridge'

export interface MountedPageTools {
    globalLogic: ContentScriptGlobalUILogic
    cleanup(): Promise<void>
}

interface PageToolsOptions {
    transport: RpcTransport
    errorHandling: ErrorHandlingServiceInterface
    pageHelperHost: MobilePageHelperHost
    baseUrl: string
    tabId: number
    renderMode: 'mobile-browser' | 'viewer-frame'
    sidebar?: MobilePageHelperSidebarOpener
    inlineIcons?: Record<string, string>
    linkedInBridge?: LinkedInPostTagPickerBridgeComponent
    createMount(): Mount
    removeMount(mount: Mount): void
    isCurrent(): boolean
    onMount(tools: MountedPageTools): void
    unmountContentScript(): void
}

class PageToolsErrorBoundary extends Component<
    {
        children: ReactNode
        onRuntimeError: (error: unknown) => void
    },
    { hasError: boolean }
> {
    state = { hasError: false }

    static getDerivedStateFromError(): { hasError: boolean } {
        return { hasError: true }
    }

    componentDidCatch(error: unknown): void {
        this.props.onRuntimeError(error)
    }

    render(): ReactNode {
        return this.state.hasError ? null : this.props.children
    }
}

/** Only the scoped page tools run alongside a website's scripts. The host
 * owns the sidebar and the transport, including its scope and lifetime. */
export async function mountPageHelperTools(
    options: PageToolsOptions,
): Promise<void> {
    const mockChrome = setupMockChrome({
        tabId: options.tabId,
        baseUrl: options.baseUrl,
    })
    globalThis.chrome = mockChrome
    const bgModules = createPageHelperBackground({
        transport: options.transport,
        errorHandling: options.errorHandling,
        window,
    })
    const services = setupContentScriptServicesWithLazySiteLogic({
        window,
        webExtAPIs: mockChrome,
        document,
        bgModules,
        runtimeConfig: createAppRuntimeConfig(),
        inlineIcons: options.inlineIcons,
    })
    await services.icons.initialize()
    if (!options.isCurrent()) {
        services.youtubeShorts.dispose()
        return
    }
    // Without UI capabilities, shared highlights show static avatars instead
    // of profile cards, which need the user's account.
    const globalLogic = new ContentScriptGlobalUILogic({
        services,
        bgModules,
        rpcTransport: options.transport,
        pageHelperMode: true,
        initialInputs: {
            unmountContentScript: options.unmountContentScript,
        },
    })
    services.youtubeShorts.attachEvents(globalLogic.events)
    const mount = options.createMount()
    globalLogic.attachShadowRoot(mount.shadow)
    const reportRuntimeError = (error: unknown) =>
        options.errorHandling.captureError(error, {
            context: `${options.renderMode}:page-tools-render`,
            errorClass: 'red',
        })
    const root = mountComponent(
        mount,
        <PageToolsErrorBoundary onRuntimeError={reportRuntimeError}>
            <UIFrontendAppProvider context={{ services, bgModules }}>
                <InPageUiRoot
                    events={globalLogic.events}
                    globalLogic={globalLogic}
                    bgModules={bgModules}
                    services={services}
                    uiCapabilities={createPageHelperUICapabilities({
                        fullScreenOverlayRegistry,
                        TagPicker: LazyTagPicker,
                    })}
                    shadowRoot={mount.shadow}
                    renderMode={options.renderMode}
                    renderLinkedInPostTagPickerBridge={options.linkedInBridge}
                    mobilePageHelper={options.sidebar}
                />
            </UIFrontendAppProvider>
        </PageToolsErrorBoundary>,
        getUIFrontendRuntime({ services, bgModules }).app,
    )
    let detachBridge: (() => void) | undefined
    // Highlights pushed before the page finished loading anchor again on load.
    const rerenderHighlightsAfterLoad = () =>
        globalLogic.events.emitDetached({ type: 'rerenderHighlights' })
    let cleanupPromise: Promise<void> | null = null
    const pageTools = {
        globalLogic,
        cleanup: () => {
            if (cleanupPromise) {
                return cleanupPromise
            }
            cleanupPromise = (async () => {
                try {
                    window.removeEventListener(
                        'load',
                        rerenderHighlightsAfterLoad,
                    )
                    detachBridge?.()
                    services.youtubeShorts.dispose()
                    try {
                        root.unmount()
                    } finally {
                        try {
                            await services.keyboardShortcuts.cleanup()
                        } finally {
                            await globalLogic.cleanup()
                        }
                    }
                } finally {
                    options.removeMount(mount)
                }
            })()
            return cleanupPromise
        },
    }
    options.onMount(pageTools)
    try {
        await globalLogic.initialize()
        if (cleanupPromise) {
            return
        }
        detachBridge = options.pageHelperHost.attachPageTools({ globalLogic })
    } catch (error) {
        try {
            await pageTools.cleanup()
        } catch (cleanupError) {
            if (cleanupError !== error) {
                throw new AggregateError(
                    [error, cleanupError],
                    'Failed to start and clean up page tools',
                    { cause: error },
                )
            }
        }
        throw error
    }
    if (document.readyState !== 'complete') {
        window.addEventListener('load', rerenderHighlightsAfterLoad, {
            once: true,
        })
    }
}
