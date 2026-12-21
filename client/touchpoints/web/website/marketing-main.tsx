import '@/features/core/ui/app.css'
import '@/features/ui-theme/fonts.css'
import { BrowserRouter } from 'react-router-dom'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { OverlayEnvironmentProvider } from '@/features/core/ui/components/overlay'
import { MarketingProviders } from './marketing-providers'
import { MarketingRouteTree } from './marketing-routes'

// Vite's imported styles now own hot updates, including removed rules.
if (import.meta.hot) document.getElementById('dev-homepage-css')?.remove()

const rootElement = document.getElementById('root')

if (!rootElement) {
    throw new Error('Website root element not found')
}

const app = (
    <MarketingProviders>
        <BrowserRouter>
            <MarketingRouteTree />
        </BrowserRouter>
    </MarketingProviders>
)

const root = (
    <OverlayEnvironmentProvider anchor={rootElement}>
        {app}
    </OverlayEnvironmentProvider>
)

if (rootElement.hasChildNodes()) {
    hydrateRoot(rootElement, root)
} else {
    createRoot(rootElement).render(root)
}
