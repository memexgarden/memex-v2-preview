import '@/features/core/ui/app.css'
import '@/features/ui-theme/fonts.css'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { OverlayEnvironmentProvider } from '@/features/core/ui/components/overlay'
import { MarketingProviders } from './marketing-providers'
import { LandingPageChrome } from './features/landing-page-chrome/ui'
import { DynamicDirectComparisonPage } from './features/direct-comparison/ui'

const rootElement = document.getElementById('root')

if (!rootElement) {
    throw new Error('Website root element not found')
}

const app = (
    <MarketingProviders>
        <BrowserRouter>
            <Routes>
                <Route
                    path="/compare/:slug"
                    element={
                        <DynamicDirectComparisonPage
                            renderPageChrome={(page) => (
                                <LandingPageChrome suppressTopPadding>
                                    {page}
                                </LandingPageChrome>
                            )}
                        />
                    }
                />
                <Route
                    path="*"
                    element={
                        <LandingPageChrome suppressTopPadding>
                            <Navigate to="/" replace />
                        </LandingPageChrome>
                    }
                />
            </Routes>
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
