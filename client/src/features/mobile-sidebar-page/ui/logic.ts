import { Logic } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@/features/cancellation/latest-request";
import type { ExternalCurrentPage } from "@/features/global-ui-state/ui/base-logic";
import type { MobileSidebarPageContext } from "@/features/mobile-browser/page-bridge/protocol";
import { MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT } from "@/features/mobile-browser/types";
import type { PageContent } from "@/features/page-interactions/types";
import type { OptionsContextType } from "@/options-script/types";
import type { ExtUIEvent } from "@/ui-scripts/types";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/save-insufficient-credits-error";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { MobileSidebarPageBridge } from "../page-bridge";
import {
  createPageScope,
  isInPageScope,
  type MobileSidebarPageScope,
  type ResolvedMobileSidebarPageScope,
} from "../page-bridge/page-scope";
import type { MobileSidebarLayout, MobileSidebarPageRuntime } from "../types";
import {
  readNativeMessage,
  type SidebarCommand,
} from "../utils/native-message";
import {
  addPageIntent,
  takePageIntent,
  type PageIntent,
} from "../utils/page-intents";
import {
  buildAskAiEvent,
  buildSaveErrorEvent,
  buildSelectorNotesEvent,
  buildSidebarCommandEvent,
} from "../utils/sidebar-command-events";
import { isLibraryPageUrl } from "./page-entity-helpers";
import { MobileSidebarPanelPlugin } from "./mobile-sidebar-panel-plugin";
import { savePageWithHelper } from "./page-save";
import {
  findSavedPage,
  loadAuthoritativePageItems,
  loadPageEntity,
} from "./page-scope-loading";
import {
  cancelPageScopeWaiters,
  settlePageScopeWaiters,
  waitForPageScope,
  type PageScopeWaiter,
} from "./page-scope-waiters";

interface MobileSidebarPageDeps {
  context: OptionsContextType;
  layout: MobileSidebarLayout;
  window: Window;
  runtime: MobileSidebarPageRuntime;
}

interface MobileSidebarPageState {
  /** Where the sidebar's sheets and popovers render. */
  portalRoot: HTMLElement | null;
  /** A full-screen overlay (e.g. out of credits) shows in this view. */
  hasFullScreenOverlay: boolean;
}

/**
 * The mobile sidebar view: the Memex page the app shows as a panel over or
 * next to the website view. It holds the page scope the app reports, serves
 * the page helper through the scoped bridge, turns the app's commands into
 * sidebar events, and tells the app when to show or hide the panel.
 */
export class MobileSidebarPageLogic extends Logic<
  MobileSidebarPageDeps,
  MobileSidebarPageState,
  never,
  { panel: MobileSidebarPanelPlugin }
> {
  private bridge: MobileSidebarPageBridge | null = null;
  private scope: MobileSidebarPageScope | null = null;
  private pageResolveRequest = new LatestRequest(this.signal);
  private pageSavedStateRequest = new LatestRequest(this.signal);
  private pageContentRequest = new LatestRequest(this.signal);
  /** Calls waiting for their document's scope to resolve. */
  private readonly scopeWaiters: PageScopeWaiter[] = [];
  private pageHelperReadyDocumentKey: string | null = null;
  /** The website view's document the app last reported. */
  private documentKey: string | null = null;
  private latestPageContent: {
    documentKey: string;
    content: PageContent;
  } | null = null;
  private pendingPageIntents: PageIntent[] = [];

  constructor(deps: MobileSidebarPageDeps) {
    super({
      deps,
      initialState: { portalRoot: null, hasFullScreenOverlay: false },
      plugins: {
        panel: ({ context, layout, runtime }) =>
          new MobileSidebarPanelPlugin({
            layout,
            messaging: runtime.messaging,
            overlayStore: context.globalLogic.fullScreenOverlayStore,
          }),
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.pageResolveRequest = new LatestRequest(this.signal);
    this.pageSavedStateRequest = new LatestRequest(this.signal);
    this.pageContentRequest = new LatestRequest(this.signal);
    const { context, runtime, window: viewWindow } = this.deps;
    const { transport } = runtime;
    // Relayed messages belong to the app's current document; others drop.
    runtime.startTransport(() => this.documentKey);
    const bridge = new MobileSidebarPageBridge({
      transport,
      context,
      scope: {
        getScope: this.getResolvedScope,
        getPageTitle: () => this.scope?.title?.trim() || null,
        isPageHelperReady: () =>
          this.scope != null &&
          this.pageHelperReadyDocumentKey === this.scope.documentKey,
        requireScope: this.requireScope,
        isCurrentScope: (scope) => this.scope === scope,
        onPageSaveSettled: this.refreshPageSavedState,
        onPageReportsSaved: this.refreshPageSavedState,
        onPageSidebarIntent: this.handlePageSidebarIntent,
      },
      reportError: this.reportError,
    });
    this.bridge = bridge;
    bridge.start();
    this.registerCleanup(() => {
      bridge.stop();
      runtime.stopTransport();
    });

    context.globalLogic.setExternalCurrentPage(this.buildExternalPage());
    this.registerCleanup(() =>
      context.globalLogic.setExternalCurrentPage(null),
    );

    const overlayStore = context.globalLogic.fullScreenOverlayStore;
    this.registerCleanup(
      overlayStore.subscribe(() => {
        this.setState({
          hasFullScreenOverlay: overlayStore.getSnapshot() != null,
        });
        this.plugins.panel.sync();
      }),
    );

    viewWindow.addEventListener(
      MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
      this.handleNativeMessage,
    );
    this.registerCleanup(() =>
      viewWindow.removeEventListener(
        MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
        this.handleNativeMessage,
      ),
    );
    this.registerCleanup(() => cancelPageScopeWaiters(this.scopeWaiters));

    this.plugins.panel.announceReady();
  }

  /** Callback ref of the element the sidebar's sheets render into. */
  setPortalRoot = (element: HTMLElement | null): void => {
    if (this.state.portalRoot !== element) {
      this.setState({ portalRoot: element });
    }
  };

  /** The sidebar reports whether one of its surfaces shows, and its width. */
  handleSidebarPanelChange = (panel: {
    isVisible: boolean;
    widthPx: number;
  }): void => {
    const { panel: panelPlugin } = this.plugins;
    const { becameVisible, isFirstWidth } = panelPlugin.setSurface(panel);
    if (becameVisible) {
      void this.refreshPageContent();
    }
    panelPlugin.sync({ force: isFirstWidth });
  };

  private reportError = (error: unknown, context: string): void => {
    this.deps.context.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  };

  private handleNativeMessage = (event: Event): void => {
    const message = readNativeMessage((event as CustomEvent<unknown>).detail);
    if (message?.kind === "pageContext") {
      this.applyPageContext(message.context);
    } else if (message?.kind === "pageHelperReady") {
      if (message.documentKey === this.scope?.documentKey) {
        this.pageHelperReadyDocumentKey = message.documentKey;
        void this.syncPageHelper();
      }
    } else if (message?.kind === "command") {
      this.runCommand(message);
    } else if (message?.kind === "panelClosed") {
      // The app closed the panel itself (hardware Back): the sidebar
      // closes too, and reports that as it does.
      this.deps.context.events.emitDetached({ type: "sidebarClose" });
      this.deps.context.globalLogic.hideFullScreenOverlay();
    }
  };

  // ---- Page scope -------------------------------------------------------

  private getResolvedScope = (): ResolvedMobileSidebarPageScope | null =>
    this.scope?.pageId != null
      ? (this.scope as ResolvedMobileSidebarPageScope)
      : null;

  /**
   * The scope of the document current when a page call came in. A call
   * that arrives while it resolves waits for that same scope; another
   * document or URL fails it, so it never acts on a later page.
   */
  private requireScope = (): Promise<ResolvedMobileSidebarPageScope> => {
    const scope = this.scope;
    if (!scope) {
      return Promise.reject(new Error("The app reported no page"));
    }
    if (scope.pageId != null) {
      return Promise.resolve(scope as ResolvedMobileSidebarPageScope);
    }
    return waitForPageScope(this.scopeWaiters, scope);
  };

  private buildExternalPage(): ExternalCurrentPage {
    return {
      url: this.scope?.pageUrl ?? "",
      title: this.scope?.title ?? "",
      getLatestPageContent: () =>
        this.latestPageContent?.documentKey === this.scope?.documentKey
          ? (this.latestPageContent?.content ?? null)
          : null,
      saveCurrentPage: () => this.saveCurrentPage(),
    };
  }

  /**
   * A page context from the app. A new document or URL starts a new page
   * scope; only the title changing keeps it.
   */
  private applyPageContext(context: MobileSidebarPageContext): void {
    const { globalLogic } = this.deps.context;
    const previous = this.scope;
    if (previous?.documentKey !== context.documentKey) {
      this.documentKey = context.documentKey;
      // Calls to the previous document's page helper are not answered.
      this.bridge?.cancelPageHelperCalls();
      this.pageHelperReadyDocumentKey = null;
      this.pendingPageIntents = [];
    }
    if (
      previous &&
      previous.documentKey === context.documentKey &&
      previous.pageUrl === context.url
    ) {
      const nextTitle = context.title ?? previous.title;
      if (nextTitle !== previous.title) {
        previous.title = nextTitle;
        globalLogic.setExternalCurrentPage(this.buildExternalPage());
        this.bridge?.scheduleStatePush();
      }
      return;
    }

    this.pageResolveRequest.cancel();
    this.pageSavedStateRequest.cancel();
    this.pageContentRequest.cancel();
    cancelPageScopeWaiters(this.scopeWaiters);
    this.latestPageContent = null;
    this.scope = context.url
      ? createPageScope({
          documentKey: context.documentKey,
          pageUrl: context.url,
          title: context.title ?? "",
        })
      : null;
    globalLogic.setExternalCurrentPage(this.buildExternalPage());
    globalLogic.setViewerStorageReady(false);
    globalLogic.setCurrentContentEntity(undefined);
    this.bridge?.scheduleStatePush();
    if (this.scope && isLibraryPageUrl(this.scope.pageUrl)) {
      void this.resolvePageScope(this.scope);
    }
  }

  /**
   * Resolves the page's content entity from its URL, as the in-page code
   * did: the saved entity of the person's library, or the unsaved one with
   * the deterministic id. Then loads the page's notes.
   */
  private async resolvePageScope(scope: MobileSidebarPageScope): Promise<void> {
    const signal = this.pageResolveRequest.start();
    const { globalLogic, bgModules } = this.deps.context;
    try {
      const pageId = await loadPageEntity({
        globalLogic,
        pageInteractions: bgModules.pageInteractions,
        scope,
        signal,
        isCurrentScope: () => this.scope === scope,
      });
      if (!pageId || signal.aborted || this.scope !== scope) {
        return;
      }
      scope.pageId = pageId;
      globalLogic.activateViewerContent(pageId, {
        readyForStorageOps: true,
      });
      settlePageScopeWaiters(this.scopeWaiters, scope);
      this.bridge?.scheduleStatePush();
      if (this.pageHelperReadyDocumentKey === scope.documentKey) {
        void this.syncPageHelper();
      }
    } catch (error) {
      if (!signal.aborted) {
        this.reportError(error, "mobile-sidebar:resolve-page");
      }
    }
  }

  /**
   * A save through the page may have saved the page itself. The server
   * says which entity the page is now.
   */
  private refreshPageSavedState = (
    scope: ResolvedMobileSidebarPageScope,
  ): void => {
    const { globalLogic, bgModules } = this.deps.context;
    if (
      this.scope !== scope ||
      globalLogic.state.contentEntities[scope.pageId]?.unsaved !== true
    ) {
      return;
    }
    const signal = this.pageSavedStateRequest.start();
    void findSavedPage({
      pageInteractions: bgModules.pageInteractions,
      pageUrl: scope.pageUrl,
    })
      .then((page) => {
        if (page && !signal.aborted && this.scope === scope) {
          this.applySavedPage(scope, page);
        }
      })
      .catch((error) =>
        this.reportError(error, "mobile-sidebar:refresh-saved-page"),
      );
  };

  private applySavedPage(
    scope: ResolvedMobileSidebarPageScope,
    savedEntity: ContentEntity,
  ): void {
    const { globalLogic } = this.deps.context;
    globalLogic.addContentEntitiesToCache([
      { ...savedEntity, unsaved: false } as ContentEntity,
    ]);
    if (savedEntity.id !== scope.pageId) {
      scope.pageId = savedEntity.id;
      globalLogic.activateViewerContent(savedEntity.id, {
        readyForStorageOps: true,
      });
      void loadAuthoritativePageItems({
        globalLogic,
        scope,
        pageId: savedEntity.id,
        signal: this.signal,
        isCurrentScope: () => this.scope === scope,
      }).catch((error) =>
        this.reportError(error, "mobile-sidebar:load-saved-notes"),
      );
    }
    this.bridge?.scheduleStatePush();
  }

  /**
   * The page helper of the current document listens: it gets the whole
   * page state, and its page content is read for AI.
   */
  private async syncPageHelper(): Promise<void> {
    const bridge = this.bridge;
    if (!bridge) {
      return;
    }
    const signal = this.signal;
    try {
      await bridge.pushInitialState();
    } catch (error) {
      this.reportError(error, "mobile-sidebar:push-page-state");
    }
    if (signal.aborted) {
      return;
    }
    await this.refreshPageContent();
  }

  /** Reads the page's content for AI; HTML over the size limit is dropped. */
  private async refreshPageContent(): Promise<void> {
    const scope = this.scope;
    const bridge = this.bridge;
    if (
      !scope ||
      !bridge ||
      this.pageHelperReadyDocumentKey !== scope.documentKey
    ) {
      return;
    }
    const signal = this.pageContentRequest.start();
    try {
      const { html: cleanedHtml, text: innerText } =
        await bridge.extractPageContent();
      if (signal.aborted || this.scope !== scope) return;
      this.latestPageContent = {
        documentKey: scope.documentKey,
        content: { cleanedHtml, innerText },
      };
    } catch (error) {
      if (signal.aborted || this.scope !== scope) return;
      this.reportError(error, "mobile-sidebar:read-page-content");
    }
  }

  private async saveCurrentPage(): Promise<void> {
    const scope = this.getResolvedScope();
    const bridge = this.bridge;
    if (!scope || !bridge) {
      throw new Error("The page is not ready to save");
    }
    const savedEntity = await savePageWithHelper({
      globalLogic: this.deps.context.globalLogic,
      pageHelper: bridge.pageHelper,
      scope,
      isCurrentScope: () => this.scope === scope,
    });
    if (savedEntity && this.scope === scope) {
      this.applySavedPage(scope, savedEntity);
    }
  }

  // ---- Commands and page intents ----------------------------------------

  /**
   * A page UI event the page helper also sends as a command: a checked
   * event runs now, and the command that follows only opens the panel.
   */
  private handlePageSidebarIntent = (event: ExtUIEvent | null): void => {
    this.pendingPageIntents = addPageIntent(this.pendingPageIntents, {
      at: Date.now(),
      isAccepted: event != null,
    });
    if (!event) {
      return;
    }
    this.plugins.panel.runWhenSidebarMounted(() => {
      if (event.type === "dashboardSelectorNoteViewRequested") {
        this.openSelectorNotes(event.selectorId);
        return;
      }
      this.deps.context.events.emitDetached(event);
    });
  };

  /** Opens the notes on a highlight's note, as the dashboard's "view note". */
  private openSelectorNotes(selectorId: string): void {
    const { globalLogic, events } = this.deps.context;
    events.emitDetached(
      buildSelectorNotesEvent(
        globalLogic.plugins.highlightAnchoring,
        selectorId,
      ),
    );
  }

  private runCommand(command: SidebarCommand): void {
    const { intent, rest } = takePageIntent(
      this.pendingPageIntents,
      Date.now(),
    );
    this.pendingPageIntents = rest;
    this.plugins.panel.expectCommandSurface();
    if (intent?.isAccepted) {
      return;
    }
    this.plugins.panel.runWhenSidebarMounted(() =>
      this.runSidebarAction(command),
    );
  }

  private runSidebarAction(command: SidebarCommand): void {
    const { action, selectorId, triggerViewportY } = command;
    const { globalLogic, events } = this.deps.context;
    if (action === "savePage") {
      this.savePageFromCommand();
      return;
    }
    const scope = this.getResolvedScope();
    if (
      action === "showNotes" &&
      selectorId &&
      scope &&
      isInPageScope(globalLogic.state, scope, selectorId)
    ) {
      this.openSelectorNotes(selectorId);
      return;
    }
    if (action === "askAi") {
      this.openAskAi();
      return;
    }
    events.emitDetached(
      buildSidebarCommandEvent({
        action,
        layout: this.deps.layout,
        triggerViewportY,
      }),
    );
  }

  /**
   * Opens Ask AI about the page. A command can come from the page itself
   * (the app relays the page helper's request), so the run starts only
   * with a tap in the sidebar view, never at once.
   */
  private openAskAi(): void {
    const { globalLogic, events } = this.deps.context;
    void this.refreshPageContent();
    events.emitDetached(
      buildAskAiEvent(globalLogic.state, this.getResolvedScope()),
    );
  }

  /**
   * Saves the page without opening a sidebar surface: the panel closes at
   * once unless the save needs the out-of-credits overlay.
   */
  private savePageFromCommand(): void {
    const save = this.deps.context.globalLogic.savePage();
    this.plugins.panel.sync({ force: true });
    void save.catch((error: unknown) => {
      if (error instanceof SaveInsufficientCreditsError) {
        return;
      }
      this.reportError(error, "mobile-sidebar:save-page");
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person asked for this save, so its failure shows also after the view closed.
      this.deps.context.events.emitDetached(buildSaveErrorEvent(error));
    });
  }
}
