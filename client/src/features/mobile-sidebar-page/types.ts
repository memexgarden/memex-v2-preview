import type { ExtGlobalUIState } from "@/features/global-ui-state/types";
import type { RpcTransport } from "@/features/web-extension-rpc/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { WebContentType } from "@app/common/features/page-interactions/types";

/** `overlay` on a phone, `side` next to the page on tablets and desktops. */
export type MobileSidebarLayout = "overlay" | "side";

export interface MobileSidebarPageBridgeTransport extends RpcTransport {
  rejectPendingCalls(error: Error): void;
}

export interface MobileSidebarPageRuntime {
  transport: MobileSidebarPageBridgeTransport;
  startTransport(getDocumentKey: () => string | null): void;
  stopTransport(): void;
  messaging: MobileSidebarMessagingServiceInterface;
}

export interface MobileSidebarMessagingServiceInterface {
  postMessage(message: { type: string }): void;
}

/**
 * The page the sidebar view works on, as the app reported it in
 * `MOBILE_SIDEBAR_PAGE_CONTEXT`, and what the page may change. Nothing the
 * page sends adds to it: page state only feeds the rendering cache.
 */
export interface MobileSidebarPageScope {
  documentKey: string;
  pageUrl: string;
  title: string;
  /** The page's content entity id, once the sidebar view resolved it. */
  pageId: string | null;
  /** Highlights of the page the sidebar view loaded from the backend. */
  loadedSelectorIds: Set<string>;
  /** The person's own notes on the page, loaded from the backend. */
  loadedAnnotationIds: Set<string>;
  /** Highlights whose id is derived from this page's external id. */
  verifiedSelectorIds: Set<string>;
  /** Highlights and notes saved through the bridge in this document. */
  createdSelectorIds: Set<string>;
  createdAnnotationIds: Set<string>;
  /**
   * Ids `generateContentId` handed out in this document. Each creates one
   * note or one image, then it is used up.
   */
  mintedIds: Set<string>;
  /** Images uploaded through the bridge in this document. */
  uploadedImageIds: Set<string>;
  /**
   * Handed-out ids a note or image creation used: the same creation may
   * retry with it until it succeeds, nothing else may use it.
   */
  pendingCreationIds: Map<string, "annotation" | "image">;
}

export type ResolvedMobileSidebarPageScope = MobileSidebarPageScope & {
  pageId: string;
};

export type PageScopeState = Pick<
  ExtGlobalUIState,
  "contentEntities" | "referencesByContentEntityId" | "user"
>;

export interface PageIdentity {
  type: WebContentType;
  externalId: string;
}

export interface PageHelperScopeAccess {
  /**
   * The resolved scope of the document current when the call came in.
   * Waits a bounded time while it resolves; rejects when the document
   * changes or the time runs out, never with a later document's scope.
   */
  requireScope(): Promise<ResolvedMobileSidebarPageScope>;
  /** False once the app reported another document or URL. */
  isCurrentScope(scope: ResolvedMobileSidebarPageScope): boolean;
  /** The page reports a save that may have saved the page itself. */
  onPageSaveSettled(scope: ResolvedMobileSidebarPageScope): void;
}

export interface MobileSidebarPageBridgeScope extends PageHelperScopeAccess {
  /** The resolved scope of the current page, or null while it resolves. */
  getScope(): ResolvedMobileSidebarPageScope | null;
  /** Title the app reported for the current page, even before its scope resolves. */
  getPageTitle?(): string | null;
  /** The page helper of the current document said it listens. */
  isPageHelperReady(): boolean;
  /** The page says its page is saved; the sidebar view checks that. */
  onPageReportsSaved(scope: ResolvedMobileSidebarPageScope): void;
  /**
   * A page UI event the page helper also sends as a sidebar command:
   * `event` is the checked event, or null when it was dropped.
   */
  onPageSidebarIntent(event: ExtUIEvent | null): void;
}

export interface MobileSidebarPageBridgeDependencies {
  /**
   * The app's relay here; the desktop viewer passes its iframe's
   * postMessage transport.
   */
  transport: MobileSidebarPageBridgeTransport;
  context: Pick<OptionsContextType, "bgModules" | "globalLogic" | "events">;
  scope: MobileSidebarPageBridgeScope;
  reportError(error: unknown, context: string): void;
}

/** The bridge between a view of the app and the page helper of one page. */
export interface MobileSidebarPageBridgeInterface {
  start(): void;
  stop(): void;
  pushInitialState(): Promise<void>;
  scheduleStatePush(): void;
  cancelPageHelperCalls(): void;
}

/**
 * The page bridge and its page rules, for a view of another feature. The
 * composition supplies it.
 */
export interface PageBridgeRuntime {
  createBridge(
    deps: MobileSidebarPageBridgeDependencies,
  ): MobileSidebarPageBridgeInterface;
  createPageScope(params: {
    documentKey: string;
    pageUrl: string;
    title: string;
  }): MobileSidebarPageScope;
  addLoadedPageItems(
    state: PageScopeState,
    scope: ResolvedMobileSidebarPageScope,
  ): void;
  getPageIdentity(url: string): PageIdentity | null;
  isEntityOfPage(
    entity: { url?: unknown; type?: unknown; external_id?: unknown } | null,
    pageUrl: string,
  ): boolean;
}
