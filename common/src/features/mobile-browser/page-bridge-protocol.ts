import {
    MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
    MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
    MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
    type MobileSidebarDrawerAction,
} from './mobile-browser-messages'

/**
 * Contract between the three parts of the mobile in-app browser.
 *
 * - Page helper: the script the app injects into the website view. It draws
 *   highlights, the selection tooltip and the phone header and footer. It
 *   holds no session, no backend URL and no database client. Every script on
 *   the website can read and fake anything the helper sends or receives.
 * - App: the native shell. It shows the sidebar view as a panel over the
 *   website view, relays messages between the two views, and is the only
 *   source of the website view's real URL.
 * - Sidebar view: the Memex page at `MOBILE_SIDEBAR_PAGE_PATH`, loaded from
 *   the instance's own origin (hosted or self-hosted), signed in like the
 *   dashboard view. It runs the background modules and the full sidebar UI.
 *
 * Relay: both views talk RPC with `MobileNativeRpcTransport`, which uses the
 * `MOBILE_CONTENT_SCRIPT_RPC_*` message types. The app forwards those three
 * types between the views after it checks their shape and size. It sets
 * `documentKey` on messages from the website view before it forwards them.
 * The sidebar view serves only the scoped modules in `PAGE_HELPER_ALLOWED_CALLS`.
 * It checks each call against the page scope the app reported in
 * `MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE`.
 */

export const MOBILE_SIDEBAR_PAGE_PATH = '/mobile-sidebar/'

/**
 * App -> sidebar view. Sent when the sidebar view is ready and on every
 * main-frame navigation of the website view. The values come from native
 * WebView navigation events only, never from messages of the website.
 * `documentKey` changes with every new main-frame document; the sidebar view
 * drops its page scope when it changes.
 */
export const MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE =
    'MEMEX_MOBILE_SIDEBAR_PAGE_CONTEXT'

export interface MobileSidebarPageContext {
    url: string | null
    title: string | null
    documentKey: string
    canGoBack: boolean
    canGoForward: boolean
    isLoading: boolean
    /** The library URL the app saved this page under, when it knows one. */
    savedUrl: string | null
}

export interface MobileSidebarPageContextMessage {
    type: typeof MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE
    context: MobileSidebarPageContext
}

/**
 * Page helper -> app. A tap on the phone chrome, the tooltip or a highlight
 * that needs the full sidebar. The app shows the panel and forwards the
 * action to the sidebar view as `MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE`.
 */
export const MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE =
    'MEMEX_MOBILE_PAGE_HELPER_OPEN_SIDEBAR'

export interface MobilePageHelperOpenSidebarMessage {
    type: typeof MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE
    action: MobileSidebarDrawerAction
    /** Activating control's vertical center as a fraction of the visible viewport. */
    triggerViewportY?: number
    /** A clicked highlight; the sidebar view checks it belongs to the page. */
    selectorId?: string
}

/** App -> sidebar view: run a sidebar action the person tapped. */
export const MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE =
    'MEMEX_MOBILE_SIDEBAR_COMMAND'

export interface MobileSidebarCommandMessage {
    type: typeof MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE
    action: MobileSidebarDrawerAction
    /** Activating control's vertical center as a fraction of the visible viewport. */
    triggerViewportY?: number
    selectorId?: string
}

/**
 * Sidebar view -> app: show or hide the panel. `overlay` covers the website
 * view (phone: the sidebar draws its own sheet and backdrop). `side` puts the
 * sidebar view next to the website view, `sideWidthPx` wide, and narrows the
 * website view (tablet and desktop layouts).
 */
export const MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE = 'MEMEX_MOBILE_SIDEBAR_PANEL'

export interface MobileSidebarPanelMessage {
    type: typeof MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE
    request: 'open' | 'close'
    layout: 'overlay' | 'side'
    sideWidthPx?: number
}

/**
 * App -> sidebar view: when the app closes the panel itself (hardware Back
 * without an open sidebar overlay), it sends the sidebar view a
 * `MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE` message with `request: 'close'`, so the
 * sidebar UI closes too.
 */

/**
 * Sidebar view -> app: its bridge is listening. The app then sends the page
 * context and starts relaying page helper messages. The sidebar view sends
 * its panel state immediately for the overlay layout. In the side layout,
 * it waits for the sidebar to report its width.
 */
export const MOBILE_SIDEBAR_READY_MESSAGE_TYPE = 'MEMEX_MOBILE_SIDEBAR_READY'

/**
 * App -> sidebar view: the page helper of the current document posted
 * `MOBILE_CONTENT_SCRIPT_BRIDGE_READY`. The sidebar view (re)sends its state
 * push for `documentKey` then; calls into the page helper before this may
 * never be answered. The app sends it only for the current main-frame
 * document, after the matching page context.
 */
export const MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE =
    'MEMEX_MOBILE_SIDEBAR_PAGE_HELPER_READY'

export interface MobileSidebarPageHelperReadyMessage {
    type: typeof MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE
    documentKey: string
}

// The app's own document-start script in the website view posts
// `MEMEX_MOBILE_WEBVIEW_DOCUMENT_STARTED`. The app handles it before the
// allowlist below and reads no data from it: it only marks that a document
// started; the URL comes from native state.

/**
 * The only message types the app accepts from the website view. Everything
 * else is dropped, including session sync, auth requests, native fetch,
 * native WebSocket, asset fetch, open URL, open external URL, save URL,
 * upgrade, restore purchase, share, theme, vibration and image fullscreen.
 * Those come from the sidebar view instead.
 */
export const MOBILE_PAGE_HELPER_ALLOWED_MESSAGE_TYPES = [
    MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
    MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
    MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE,
    MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
    MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
] as const

/** Largest relayed message, in UTF-16 code units of the JSON string. */
export const MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH = 8 * 1024 * 1024

/**
 * Longest page HTML or text the sidebar view takes from the page helper, in
 * characters. The page helper trims to it before it answers, so an answer
 * fits the relay; the sidebar view ignores anything longer.
 */
export const MOBILE_PAGE_CONTENT_MAX_LENGTH = 4_000_000

/**
 * Document binding of relayed RPC messages. Each relayed
 * `MOBILE_CONTENT_SCRIPT_RPC_*` message carries this field:
 * - Website view -> sidebar view: the app sets it to the `documentKey` of the
 *   website view's current main-frame document when the message arrives,
 *   overwriting any value the page sent. The sidebar view drops messages
 *   whose key is not its current page context's `documentKey`.
 * - Sidebar view -> website view: the sidebar view sets it to the
 *   `documentKey` the message belongs to. The app drops the message unless
 *   that key is still the website view's current document.
 */
export const MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD = 'documentKey'

/**
 * The background calls the sidebar view serves to the page helper. Every
 * other module and method is unknown to the page helper. Each call is
 * checked in the sidebar view against the page scope:
 *
 * - `pageUrl`: the URL from the latest page context.
 * - `pageId`: the content entity id the sidebar view resolved for `pageUrl`.
 * - `pageSelectorIds` / `pageAnnotationIds`: the person's selectors and
 *   annotations on `pageId`, plus those created through the bridge.
 * - Same site: the URL's registrable domain equals `pageUrl`'s.
 *
 * Rules per method:
 * - `pageInteractions.saveAnnotationWithRelationships`: a new annotation, or
 *   one in `pageAnnotationIds`. Selectors must target `pageId`. The page
 *   entity's URL fields are overwritten from `pageUrl`. No tags, no public
 *   token, no shared resource ids from the page.
 * - `updateSelector`, `deleteSelector`: selector in `pageSelectorIds`.
 * - `deleteAnnotation`: annotation in `pageAnnotationIds`.
 * - `generateContentId`: no checks.
 * - `getUserProfilesByIds`: only authors of notes on `pageId`.
 * - `saveContentEntity`, `createPageFromData`, `saveTikTokFromFeed`,
 *   `saveFacebookReelFromFeed`, `saveYoutubeShortFromFeed`,
 *   `getContentInfoByExternalId`: the URL in the arguments is same site as
 *   `pageUrl`. Returned data is limited to what the caller needs (saved or
 *   not, ids), never page HTML or other pages.
 * - `imageSupport.uploadImage`: reference images only, size-capped.
 * - `onboarding.*`: as listed, no checks beyond argument shape.
 * - `settings.updateSettings`: the sidebar view diffs the request against the
 *   current settings and applies only changes to the highlight tooltip
 *   settings and to the tooltip block list for `pageUrl`'s own site.
 * - `settings.getLocalSetting` / `setLocalSetting`: only the keys the page
 *   helper's YouTube and video tools use, listed in the sidebar view.
 * - `settings.getSettingsForSettingsRoute`: only the fields the site buttons
 *   read, never keys, tokens or account data.
 * - `youtubeTranscripts.*`: the video id belongs to `pageUrl`.
 * - `errorHandling` events: `captureError` only, rate-limited.
 */
export const PAGE_HELPER_ALLOWED_CALLS = {
    pageInteractions: [
        'saveAnnotationWithRelationships',
        'updateSelector',
        'deleteSelector',
        'deleteAnnotation',
        'generateContentId',
        'getUserProfilesByIds',
        'saveContentEntity',
        'createPageFromData',
        'saveTikTokFromFeed',
        'saveFacebookReelFromFeed',
        'saveYoutubeShortFromFeed',
        'getContentInfoByExternalId',
    ],
    imageSupport: ['uploadImage'],
    onboarding: [
        'trackAnnotationSave',
        'completeSubsteps',
        'trackAction',
        'trackSummarizeStart',
    ],
    settings: [
        'updateSettings',
        'getLocalSetting',
        'setLocalSetting',
        'getSettingsForSettingsRoute',
    ],
    youtubeTranscripts: ['fetchTranscript', 'setPagePlaybackRate'],
} as const

export type PageHelperAllowedModule = keyof typeof PAGE_HELPER_ALLOWED_CALLS

/**
 * The RPC module the page helper registers for the sidebar view. Its methods
 * are `MobilePageHelperContentScriptInterface`
 * (`in-page-ui/page-helper/types.ts`): page data, page content and the save
 * request for saving and AI, and scrolling to a highlight. The sidebar view
 * treats every answer as untrusted page content. UI events travel on this
 * module's `event` RPC event in both directions, as in the desktop viewer.
 */
export const PAGE_HELPER_CONTENT_SCRIPT_MODULE = 'content-script'

/**
 * State sync names, shared with the desktop viewer
 * (`content-viewer/live-web-bridge`): the page helper serves
 * `applyParentStateUpdate` on `viewer-content-bridge-sync`, listens to
 * `parentStateUpdate` events, and emits `frameStateUpdate` events with its
 * `contentEntities` / `referencesByContentEntityId` maps. The sidebar view
 * merges only entries of its page scope from those. (Not re-exported here:
 * the native app imports this file and must not bundle the bridge.)
 */
