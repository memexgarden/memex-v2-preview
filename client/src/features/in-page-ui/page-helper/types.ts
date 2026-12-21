import type { PageContent } from '@/features/page-interactions/types'
import type {
    ContentEntity,
    PageEntity,
    SubstackPostEntity,
} from '@app/common/features/page-interactions/types'
import type { MobileSidebarDrawerAction } from '@/features/mobile-browser/types'
import type { WebExtensionBackgroundRemoteInterface } from '@/features/web-extension-api/background/types'

export type PageHelperBrowserServiceInterface = Pick<
    WebExtensionBackgroundRemoteInterface,
    'notifyWhenCustomElementDefined' | 'openTab'
>

export interface PageHelperInstagramPreferenceStorageInterface {
    get(): boolean | null
    set(muted: boolean): void
}

/**
 * What the mobile page helper (the script in the website view of the in-app
 * browser) serves the sidebar view under `PAGE_HELPER_CONTENT_SCRIPT_MODULE`
 * (`mobile-browser/page-bridge/protocol.ts`). Every answer is page content:
 * the sidebar view must treat it as untrusted.
 */
export interface MobilePageHelperContentScriptInterface {
    /** The page's entity fields read from its metadata (title, author, …). */
    getCurrentPageData(): Promise<Partial<PageEntity | SubstackPostEntity>>
    /** The page's cleaned HTML and text, for AI and full-text use. */
    extractPageContent(): Promise<PageContent>
    /**
     * The save request the page builds for its current content entity, as
     * the in-page save sent it before: entity fields, URL and cleaned HTML.
     * Needs the `currentContentEntity` the sidebar view pushed.
     */
    getCurrentPageSaveRequest(): Promise<{
        data: Partial<ContentEntity> & { url: string }
        skipFetchHydration?: boolean
    }>
    /** Anchors a highlight of this page and scrolls to it. */
    anchorAndScrollToSelector(options: { contentId: string }): Promise<void>
}

/**
 * The page helper's way to show the sidebar view: it posts
 * `MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE` to the app.
 */
export interface MobilePageHelperSidebarOpener {
    openSidebar(
        action: MobileSidebarDrawerAction,
        selectorId?: string,
        triggerViewportY?: number,
    ): void
}
