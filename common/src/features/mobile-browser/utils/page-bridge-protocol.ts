export * from "../types";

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

/**
 * Longest page HTML or text the sidebar view takes from the page helper, in
 * characters. The page helper trims to it before it answers, so an answer
 * fits the relay; the sidebar view ignores anything longer.
 */
export const MOBILE_PAGE_CONTENT_MAX_LENGTH = 4_000_000;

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
    "saveAnnotationWithRelationships",
    "updateSelector",
    "deleteSelector",
    "deleteAnnotation",
    "generateContentId",
    "getUserProfilesByIds",
    "saveContentEntity",
    "createPageFromData",
    "saveTikTokFromFeed",
    "saveFacebookReelFromFeed",
    "saveYoutubeShortFromFeed",
    "getContentInfoByExternalId",
  ],
  imageSupport: ["uploadImage"],
  onboarding: [
    "trackAnnotationSave",
    "completeSubsteps",
    "trackAction",
    "trackSummarizeStart",
  ],
  settings: [
    "updateSettings",
    "getLocalSetting",
    "setLocalSetting",
    "getSettingsForSettingsRoute",
  ],
  youtubeTranscripts: ["fetchTranscript", "setPagePlaybackRate"],
} as const;

export type PageHelperAllowedModule = keyof typeof PAGE_HELPER_ALLOWED_CALLS;

/**
 * The RPC module the page helper registers for the sidebar view. Its methods
 * are `MobilePageHelperContentScriptInterface`
 * (`in-page-ui/ui/page-helper/types.ts`): page data, page content and the save
 * request for saving and AI, and scrolling to a highlight. The sidebar view
 * treats every answer as untrusted page content. UI events travel on this
 * module's `event` RPC event in both directions, as in the desktop viewer.
 */
export const PAGE_HELPER_CONTENT_SCRIPT_MODULE = "content-script";

/**
 * State sync names, shared with the desktop viewer
 * (`content-viewer/utils/live-web-bridge`): the page helper serves
 * `applyParentStateUpdate` on `viewer-content-bridge-sync`, listens to
 * `parentStateUpdate` events, and emits `frameStateUpdate` events with its
 * `contentEntities` / `referencesByContentEntityId` maps. The sidebar view
 * merges only entries of its page scope from those. (Not re-exported here:
 * the native app imports this file and must not bundle the bridge.)
 */
