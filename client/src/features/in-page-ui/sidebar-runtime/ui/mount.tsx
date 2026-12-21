import type { App } from '@/features/core/types'
import {
    Component,
    type ComponentProps,
    type ComponentType,
    type ReactNode,
} from 'react'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { ContentScriptServices } from '@/services/content-script/types'
import {
    createRpcServer,
    type RpcTransport,
} from '@/features/web-extension-rpc'
import type { ContentScriptGlobalUILogic } from '@/features/global-ui-state/ui/content-script-logic'
import {
    mountComponent,
    type Mount,
} from '@/features/in-page-ui/ui/shadow-dom-container'
import {
    InPageUiRoot,
    type LinkedInPostTagPickerBridgeComponent,
} from '@/features/in-page-ui/ui/root'
import type {
    MobileBrowserNavigationControls,
    SidebarRuntimeRenderMode,
} from '../types'
import type { Tab } from '@/features/in-page-ui/types'
import { createAppUICapabilities } from '@/ui-scripts/app-ui-capabilities'

// Keep this module free of the UI stylesheet: the mobile sidebar's drawer
// stage mounts into the shadow root the core stage already styled.
// `index.tsx` creates a styled mount and delegates here.

export const DEFAULT_HOST_ELEMENT_ID = 'memex-in-page-ui-host'
export const DEFAULT_CONTAINER_ELEMENT_ID = 'memex-in-page-ui-container'
const DEFAULT_GLOBAL_STYLE_ELEMENT_ID = 'memex-global-styles'

export interface MountSidebarRuntimeParams {
    app: App
    bgModules: BackgroundModuleRemoteInterfaces
    services: ContentScriptServices
    globalLogic: ContentScriptGlobalUILogic
    rpcTransport: RpcTransport
    renderMode: SidebarRuntimeRenderMode
    mobileBrowserNavigation?: MobileBrowserNavigationControls
    hostElementId?: string
    containerElementId?: string
    hostElementCss?: string
    containerElementCss?: string
    globalStyleElementId?: string
    globalStyleCss?: string
    forceOpen?: boolean
    defaultSidebarMode?: 'overlay' | 'sideBySide'
    defaultSidebarTab?: Tab
    defaultSidebarQueryMode?: 'search' | 'ask'
    useDocumentFlowSidepanel?: boolean
    suppressLoadStateReinitialize?: boolean
    forceMobileSidebarLayout?: boolean
    forceDesktopSidebarLayout?: boolean
    onMobileUiReady?: () => void
    onRuntimeError?: (error: unknown) => void
    renderLinkedInPostTagPickerBridge?: LinkedInPostTagPickerBridgeComponent
    RootComponent?: ComponentType<ComponentProps<typeof InPageUiRoot>>
    /** The sidebar the in-page UI renders (`InPageUiRoot`'s `SidebarComponent`). */
    SidebarComponent: ComponentProps<typeof InPageUiRoot>['SidebarComponent']
}

export interface MountedSidebarRuntime {
    shadowRoot: ShadowRoot
    cleanup(): Promise<void>
}

class SidebarRuntimeErrorBoundary extends Component<
    {
        children: ReactNode
        onRuntimeError?: (error: unknown) => void
    },
    { hasError: boolean }
> {
    state = { hasError: false }

    static getDerivedStateFromError(): { hasError: boolean } {
        return { hasError: true }
    }

    componentDidCatch(error: unknown): void {
        this.props.onRuntimeError?.(error)
    }

    render(): ReactNode {
        if (this.state.hasError) {
            return null
        }

        return this.props.children
    }
}

export const removeSidebarRuntimeDom = (params?: {
    hostElementId?: string
    globalStyleElementId?: string
}): void => {
    document
        .getElementById(params?.hostElementId ?? DEFAULT_HOST_ELEMENT_ID)
        ?.remove()
    document
        .getElementById(
            params?.globalStyleElementId ?? DEFAULT_GLOBAL_STYLE_ELEMENT_ID,
        )
        ?.remove()
}

/**
 * Mounts the sidebar runtime into a mount the caller created. `removeMount`
 * removes that mount again on cleanup.
 */
export async function mountSidebarRuntimeInto(
    params: Omit<
        MountSidebarRuntimeParams,
        | 'hostElementId'
        | 'containerElementId'
        | 'hostElementCss'
        | 'containerElementCss'
    > & {
        mount: Mount
        removeMount(): void
    },
): Promise<MountedSidebarRuntime> {
    const { mount } = params
    const globalStyleElementId =
        params.globalStyleElementId ?? DEFAULT_GLOBAL_STYLE_ELEMENT_ID
    const removeGlobalStyle = () =>
        document.getElementById(globalStyleElementId)?.remove()

    removeGlobalStyle()

    if (params.globalStyleCss) {
        const style = document.createElement('style')
        style.id = globalStyleElementId
        style.textContent = params.globalStyleCss
        document.head.appendChild(style)
    }

    // The viewer frame's page helper host serves the desktop viewer its own
    // checked content-script module and UI events instead.
    const unmountRpcServer =
        params.renderMode === 'viewer-frame'
            ? () => {}
            : createRpcServer(params.rpcTransport, {
                  'content-script': params.globalLogic,
              })

    params.globalLogic.attachShadowRoot(mount.shadow)

    const RootComponent = params.RootComponent ?? InPageUiRoot

    const root = mountComponent(
        mount,
        <SidebarRuntimeErrorBoundary onRuntimeError={params.onRuntimeError}>
            <RootComponent
                events={params.globalLogic.events}
                globalLogic={params.globalLogic}
                bgModules={params.bgModules}
                services={params.services}
                uiCapabilities={createAppUICapabilities()}
                shadowRoot={mount.shadow}
                renderMode={params.renderMode}
                mobileBrowserNavigation={params.mobileBrowserNavigation}
                defaultSidebarMode={params.defaultSidebarMode}
                defaultSidebarTab={params.defaultSidebarTab}
                defaultSidebarQueryMode={params.defaultSidebarQueryMode}
                useDocumentFlowSidepanel={params.useDocumentFlowSidepanel}
                suppressLoadStateReinitialize={
                    params.suppressLoadStateReinitialize
                }
                forceInitialSidebarOpen={params.forceOpen !== false}
                forceMobileSidebarLayout={params.forceMobileSidebarLayout}
                forceDesktopSidebarLayout={params.forceDesktopSidebarLayout}
                onMobileUiReady={params.onMobileUiReady}
                renderLinkedInPostTagPickerBridge={
                    params.renderLinkedInPostTagPickerBridge
                }
                SidebarComponent={params.SidebarComponent}
            />
        </SidebarRuntimeErrorBoundary>,
        params.app,
    )

    let cleanupPromise: Promise<void> | null = null
    const cleanup = (): Promise<void> => {
        if (cleanupPromise) {
            return cleanupPromise
        }

        cleanupPromise = (async () => {
            try {
                root.unmount()
            } finally {
                try {
                    await params.services.keyboardShortcuts.cleanup()
                } finally {
                    try {
                        await params.globalLogic.cleanup()
                    } finally {
                        unmountRpcServer()
                        params.removeMount()
                        removeGlobalStyle()
                    }
                }
            }
        })()

        return cleanupPromise
    }

    if (params.renderMode === 'viewer-frame') {
        params.globalLogic.setInitialPageInfoLoadSkipped(true)
        void params.globalLogic.initialize().catch(
            params.onRuntimeError ??
                ((error) => {
                    params.services.logger.error(
                        'Failed to initialize sidebar runtime',
                        { error },
                    )
                }),
        )
    } else {
        try {
            await params.globalLogic.initialize()
        } catch (error) {
            await cleanup().catch(() => undefined)
            throw error
        }
    }

    return {
        shadowRoot: mount.shadow,
        cleanup,
    }
}
