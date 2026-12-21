import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { FrontendAppProvider } from '@/features/core/ui/frontend-app-context'
import { OverlayEnvironmentProvider } from '@/features/core/ui/components/overlay'
import { IconsContext } from '@/features/icons/ui/provider'
import { ICON_EXT_PATH_REGISTRY } from '@/features/icons/constants'
import { FontLoader } from '@/features/ui-theme/font-loader'
import { ThemeProvider } from '@/features/ui-theme/provider'
import { getPublicWebApp } from '../../../../public-frontend-app'

export function mountSetupPage(page: ReactNode) {
    const root = document.getElementById('root')
    if (!root) throw new Error('Memex setup root element not found')
    const theme =
        window.localStorage.getItem('memex-ext-ui-theme') ??
        (window.matchMedia('(prefers-color-scheme: light)').matches
            ? 'light'
            : 'dark')
    createRoot(root).render(
        <FrontendAppProvider app={getPublicWebApp()}>
            <OverlayEnvironmentProvider anchor={root}>
                <ThemeProvider
                    defaultTheme={theme === 'light' ? 'light' : 'dark'}
                >
                    <FontLoader />
                    <IconsContext.Provider value={ICON_EXT_PATH_REGISTRY}>
                        {page}
                    </IconsContext.Provider>
                </ThemeProvider>
            </OverlayEnvironmentProvider>
        </FrontendAppProvider>,
    )
}
