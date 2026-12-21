import { createRoot, hydrateRoot } from 'react-dom/client'
import { OverlayEnvironmentProvider } from '@/features/core/ui/components/overlay'
import { ResponsiveToastProvider } from '@/features/core/ui/components/responsive-toast-provider'
import WebsiteApp from './app-routes'
import { preloadDashboardBoot, type DashboardBoot } from './frontend-app'
import { registerAppShellServiceWorker } from './app-shell-cache'
import { unregisterViewerProxyServiceWorkers } from './viewer-proxy-service-workers'
import { exposeDashboardMcpCatalog } from '@/features/dashboard/mcp-discovery'

function renderWebsite(dashboardBoot?: DashboardBoot): void {
    const rootElement = document.getElementById('root')

    if (!rootElement) {
        throw new Error('Website root element not found')
    }

    const app = <WebsiteApp dashboardBoot={dashboardBoot} />

    const root = (
        <OverlayEnvironmentProvider anchor={rootElement}>
            <ResponsiveToastProvider>{app}</ResponsiveToastProvider>
        </OverlayEnvironmentProvider>
    )

    if (rootElement.hasChildNodes()) {
        hydrateRoot(rootElement, root)
    } else {
        createRoot(rootElement).render(root)
    }
}

if (typeof window !== 'undefined') {
    registerAppShellServiceWorker()
    unregisterViewerProxyServiceWorkers()
    exposeDashboardMcpCatalog({ document, location: window.location, window })
    const boot = preloadDashboardBoot()
    if (boot) {
        void boot.then(renderWebsite)
    } else {
        renderWebsite()
    }
}
