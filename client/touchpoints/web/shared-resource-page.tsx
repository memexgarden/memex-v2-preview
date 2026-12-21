import { SearchComponent } from '@/features/search/ui/search-container'
import { OpenSearchResultSurfaceContext } from '@/features/search/ui/search-container/open-search-result'
import { AgentChatView } from '@/features/agent-chat/ui'
import { ContentViewerPage } from '@/features/content-viewer/ui/page'
import { SharedViewWelcome } from '@/features/views/shared-view-welcome'
import {
    SharedResourcePage,
    type SharedResourcePageProps,
} from '@/features/sharing/ui/shared-resource-page'

const SharedResultSurface: SharedResourcePageProps['SharedResultSurface'] = ({
    children,
}) => {
    return (
        <OpenSearchResultSurfaceContext.Provider
            value={{ displayContext: 'dashboard' }}
        >
            {children}
        </OpenSearchResultSurfaceContext.Provider>
    )
}

export default function SharedResourcePageRoute(
    props: Pick<
        SharedResourcePageProps,
        'Dashboard' | 'sharedResourceId' | 'token' | 'optimisticVisitedLink'
    >,
) {
    return (
        <SharedResourcePage
            {...props}
            SearchComponent={SearchComponent}
            AgentChatView={AgentChatView}
            ContentViewerPage={ContentViewerPage}
            SharedViewWelcome={SharedViewWelcome}
            SharedResultSurface={SharedResultSurface}
        />
    )
}
