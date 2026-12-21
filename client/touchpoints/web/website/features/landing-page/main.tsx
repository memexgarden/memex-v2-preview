import '@/features/core/ui/app.css'
import { createRoot } from 'react-dom/client'
import { OverlayEnvironmentProvider } from '@/features/core/ui/components/overlay'

import WebsiteApp from '../../../app-routes'
import { MarketingProviders } from '../../marketing-routes'
import { LandingPage } from './ui'

const rootElement = document.getElementById('root')

if (!rootElement) {
    throw new Error('Landing page root element not found')
}

createRoot(rootElement).render(
    <OverlayEnvironmentProvider anchor={rootElement}>
        {window.location.pathname.startsWith('/dashboard') ||
        window.location.pathname.startsWith('/read') ||
        window.location.pathname.startsWith('/ask') ||
        window.location.pathname.startsWith('/landing-sidebar-demo') ||
        window.location.pathname.startsWith('/landing-youtube-demo') ? (
            <WebsiteApp />
        ) : (
            <MarketingProviders>
                <LandingPage />
            </MarketingProviders>
        )}
    </OverlayEnvironmentProvider>,
)
