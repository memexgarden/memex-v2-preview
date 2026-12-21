import type { FC, ReactNode } from 'react'

import { ThemeProvider } from '@/features/ui-theme/provider'
import { ICON_EXT_PATH_REGISTRY } from '@/features/icons/constants'
import { ExtUIContext } from '@/ui-scripts/context-provider'
import { OptionsContextProvider } from '@/options-script/context-provider'
import { SEOProvider } from './features/page-head/ui/seo'
import type { ResolvedSEOMeta } from './features/page-head/ui/seo'
import { FrontendAppProvider } from '@/features/core/ui/frontend-app-context'
import { getPublicWebsiteRuntime } from './marketing-runtime'
import { WebsiteDependenciesContext } from './website-dependencies'

export const MarketingProviders: FC<{
    runtime?: ReturnType<typeof getPublicWebsiteRuntime>
    children: ReactNode
    onCollectSEO?: ((meta: ResolvedSEOMeta) => void) | null
}> = ({
    children,
    onCollectSEO = null,
    runtime = getPublicWebsiteRuntime(),
}) => {
    const { app, website, marketingUIContext } = runtime

    return (
        <FrontendAppProvider app={app}>
            <WebsiteDependenciesContext.Provider value={website}>
                <ThemeProvider
                    defaultTheme="dark"
                    icons={ICON_EXT_PATH_REGISTRY}
                >
                    <ExtUIContext.Provider value={marketingUIContext}>
                        <SEOProvider onCollect={onCollectSEO}>
                            <OptionsContextProvider>
                                {children}
                            </OptionsContextProvider>
                        </SEOProvider>
                    </ExtUIContext.Provider>
                </ThemeProvider>
            </WebsiteDependenciesContext.Provider>
        </FrontendAppProvider>
    )
}
