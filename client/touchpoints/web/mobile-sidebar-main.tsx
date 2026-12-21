// The mobile sidebar view: a Memex page of its own that the app shows in a
// WebView over or next to the website view of the in-app browser. It signs
// in like the dashboard view (same origin, same stored session), runs the
// background modules and the full sidebar, and serves the page helper in the
// website view only the scoped calls of its page.
import '@/features/core/ui/app.css'
import '@/features/ui-theme/fonts.css'
import ReactDOM from 'react-dom/client'
import { lazy } from 'react'
import { ErrorBox } from '@/features/in-page-ui/ui/error-box'
import { OverlayEnvironmentProvider } from '@/features/core/ui/components/overlay'
import { ResponsiveToastProvider } from '@/features/core/ui/components/responsive-toast-provider'
import { FrontendAppProvider } from '@/features/core/ui/frontend-app-context'
import { createMobileSidebarPageRuntime } from '@/features/app-runtime/create-mobile-sidebar-page-runtime'
import {
    MobileSidebarPage,
    type MobileSidebarLayout,
} from '@/features/mobile-sidebar-page/ui'
import { MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE } from '@/features/mobile-browser/ui/mobile-browser-messages'
import { initializeBrowserDeviceInfoTracking } from '@/features/ui-environment/device-info'
import { getNativeHostEnvironment } from '@/features/ui-environment/host-environment'
import { OptionsContextProvider } from '@/options-script/context-provider'
import { ExtUIContextProvider } from '@/ui-scripts/context-provider'
import {
    getWebsiteContextApp,
    startWebsiteContextApp,
    startWebsiteGlobalLogic,
} from './frontend-app'
import { setupWebPlatformContext } from './web-platform-setup'

// Load the dashboard chunk only when the sidebar shows a full-screen overlay.
const DashboardFullScreenOverlayHost = lazy(async () => ({
    default: (await import('@/features/dashboard/ui'))
        .DashboardFullScreenOverlayHost,
}))

type WindowWithNativeBridge = Window & {
    ReactNativeWebView?: { postMessage(message: string): void }
}

async function bootMobileSidebarPage(rootElement: HTMLElement): Promise<void> {
    initializeBrowserDeviceInfoTracking()
    // The stored session of this origin, as the dashboard view uses it.
    const context = await setupWebPlatformContext({
        disableExtensionAuthSync: true,
    })
    startWebsiteContextApp(context)
    startWebsiteGlobalLogic(context)
    // A phone shows the sidebar's own sheet over the page; tablets and
    // desktops show the sidebar in a panel next to it.
    const layout: MobileSidebarLayout =
        getNativeHostEnvironment(window)?.deviceType === 'phone'
            ? 'overlay'
            : 'side'
    const runtime = createMobileSidebarPageRuntime(window)

    ReactDOM.createRoot(rootElement).render(
        <OverlayEnvironmentProvider anchor={rootElement}>
            <ResponsiveToastProvider>
                <FrontendAppProvider app={getWebsiteContextApp(context)}>
                    <ExtUIContextProvider
                        {...context}
                        globalState={undefined}
                        lifecycle={'external'}
                    >
                        <OptionsContextProvider>
                            <MobileSidebarPage
                                context={context}
                                layout={layout}
                                ErrorBox={ErrorBox}
                                DashboardFullScreenOverlayHost={
                                    DashboardFullScreenOverlayHost
                                }
                                runtime={runtime}
                            />
                        </OptionsContextProvider>
                    </ExtUIContextProvider>
                </FrontendAppProvider>
            </ResponsiveToastProvider>
        </OverlayEnvironmentProvider>,
    )
}

const rootElement = document.getElementById('root')
if (!rootElement) {
    throw new Error('The sidebar view has no root element.')
}
bootMobileSidebarPage(rootElement).catch((error: unknown) => {
    // The app reports it; the view stays empty and its panel closed.
    ;(window as WindowWithNativeBridge).ReactNativeWebView?.postMessage(
        JSON.stringify({
            type: MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
            error: error instanceof Error ? error.message : String(error),
        }),
    )
})
