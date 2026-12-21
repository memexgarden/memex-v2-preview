import { Logic } from '@app/common/features/core/logic/logic'
import { isTwitterHomeTimelineUrl } from '@/features/core/utils/twitter-timeline-url'
import type { SidebarLogicDependencies } from './logic-state'

interface SidebarPageLocationState {
    pageHref: string
    documentTitle: string
    isTwitterHomeTimelinePage: boolean
    isContentViewerRoute: boolean
}

interface SidebarPageLocationInputs {
    mobileBrowserUrl?: string
}

function readPageLocation(
    globalLogic: SidebarLogicDependencies['globalLogic'],
): SidebarPageLocationState {
    // The mobile sidebar view is a Memex page next to the page it works on:
    // the app reports that page's URL and title.
    const externalPage = globalLogic.getExternalCurrentPage()
    if (externalPage) {
        return {
            pageHref: externalPage.url,
            documentTitle: externalPage.title,
            isTwitterHomeTimelinePage: false,
            isContentViewerRoute: false,
        }
    }
    const { href, pathname } = window.location
    return {
        pageHref: href,
        documentTitle: document.title,
        isTwitterHomeTimelinePage: isTwitterHomeTimelineUrl(),
        isContentViewerRoute:
            pathname === '/read' || pathname.startsWith('/read/'),
    }
}

/**
 * Holds the host page's location and title as state, so the compiled Sidebar
 * reads them again after an in-page navigation instead of keeping a cached
 * value. A navigation resets the global page state, so the location is read
 * again on each global state change and when the mobile browser reports a
 * new URL. In the mobile sidebar view the page is the one the app shows
 * next to it.
 */
export class SidebarPageLocationLogic extends Logic<
    {
        globalLogic: SidebarLogicDependencies['globalLogic']
        initialInputs: SidebarPageLocationInputs
    },
    SidebarPageLocationState
> {
    constructor(deps: {
        globalLogic: SidebarLogicDependencies['globalLogic']
        initialInputs: SidebarPageLocationInputs
    }) {
        super({ deps, initialState: readPageLocation(deps.globalLogic) })
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            this.deps.globalLogic.subscribe(() => this.syncPageLocation()),
        )
        this.syncPageLocation()
    }

    protected onInputsChange(): void {
        this.syncPageLocation()
    }

    private syncPageLocation(): void {
        this.setState(readPageLocation(this.deps.globalLogic))
    }
}
