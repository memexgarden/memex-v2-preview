import type { FC, ReactNode } from 'react'
import {
    DynamicToolPageBase,
    ToolsOverviewPage,
    WebsiteKindleClippingsToolLanding,
} from './index'
import { PdfToolLanding } from './components/pdf-tool-landing'
import { WebsiteToolLanding } from './components/website-tool-landing'
import { YoutubeToolLanding } from './components/youtube-tool-landing'
import { YoutubeRssFeedToolLanding } from './components/youtube-rss-feed-tool-landing'
import { XPostsExportToolLanding } from './components/x-posts-export-tool-landing'
import type { ToolPageConfig } from '../types'

function renderEagerTool(pageConfig: ToolPageConfig): ReactNode {
    switch (pageConfig.toolType) {
        case 'pdf':
            return <PdfToolLanding />
        case 'web':
            return <WebsiteToolLanding />
        case 'youtube':
            return <YoutubeToolLanding mode={pageConfig.mode ?? 'transcript'} />
        case 'youtube-rss':
            return <YoutubeRssFeedToolLanding />
        case 'kindle':
            return <WebsiteKindleClippingsToolLanding />
        case 'x-posts':
            return <XPostsExportToolLanding />
        default:
            return null
    }
}

const DynamicToolPage: FC = () => (
    <DynamicToolPageBase renderTool={renderEagerTool} />
)

export { DynamicToolPage, ToolsOverviewPage }
