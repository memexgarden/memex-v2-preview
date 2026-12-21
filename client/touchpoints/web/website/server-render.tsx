import { createPublicWebsiteRuntime } from './marketing-runtime'
import { renderToString } from 'react-dom/server'
import { WebsiteSSRApp } from './marketing-ssr-app'
import { renderSEOHeadHtml } from './features/page-head/ui/seo'
import type { ResolvedSEOMeta } from './features/page-head/ui/seo'

export interface RenderedWebsiteRoute {
    appHtml: string
    headHtml: string
    styleTags: string
}

export const renderWebsiteRoute = (pathname: string): RenderedWebsiteRoute => {
    let collectedSEO: ResolvedSEOMeta | null = null

    const runtime = createPublicWebsiteRuntime()
    let appHtml: string
    try {
        appHtml = renderToString(
            <WebsiteSSRApp
                runtime={runtime}
                pathname={pathname}
                onCollectSEO={(meta) => {
                    collectedSEO = meta
                }}
            />,
        )
    } finally {
        runtime.dispose()
    }
    return {
        appHtml,
        headHtml: renderSEOHeadHtml(collectedSEO),
        // The UI styles are a static stylesheet that the built page links.
        styleTags: '',
    }
}
