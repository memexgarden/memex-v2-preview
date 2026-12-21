import type { FC } from 'react'
import type { createPublicWebsiteRuntime } from './marketing-runtime'
import { MemoryRouter } from 'react-router-dom'
import { MarketingProviders } from './marketing-providers'
import { EagerMarketingRouteTree } from './marketing-routes-eager'
import type { ResolvedSEOMeta } from './features/page-head/ui/seo'

export const WebsiteSSRApp: FC<{
    runtime: ReturnType<typeof createPublicWebsiteRuntime>
    pathname: string
    onCollectSEO?: ((meta: ResolvedSEOMeta) => void) | null
}> = ({ pathname, onCollectSEO = null, runtime }) => (
    <MarketingProviders runtime={runtime} onCollectSEO={onCollectSEO}>
        <MemoryRouter initialEntries={[pathname]}>
            <EagerMarketingRouteTree />
        </MemoryRouter>
    </MarketingProviders>
)
