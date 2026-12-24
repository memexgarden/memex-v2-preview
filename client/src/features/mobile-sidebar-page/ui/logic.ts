import { Effect } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { trackAccount } from "@/features/core/utils/track-account";
import { Logic } from "@app/common/features/core/logic/logic";
import type { ExternalCurrentPage } from "@/features/global-ui-state/types";
import {
  MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
  type MobileSidebarPageContext,
} from "@/features/mobile-browser/types";
import type { PageContent } from "@/features/page-interactions/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { MobileSidebarPageBridge } from "../utils/page-bridge/mobile-sidebar-page-bridge";
import {
  createPageScope,
  isInPageScope,
} from "../utils/page-bridge/page-scope";
import type {
  MobileSidebarLayout,
  MobileSidebarPageRuntime,
  MobileSidebarPageScope,
  ResolvedMobileSidebarPageScope,
} from "../types";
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
import { PageWork } from "./page-work";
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
  private pageWork = this.createPageWork();
  /** The last account that signed in; the scope is for this account. */
  private accountId: string | undefined;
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
    this.pageWork = this.createPageWork();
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

    this.accountId = context.globalLogic.state.user?.id;
    this.registerCleanup(
      context.globalLogic.subscribe(this.followSignedInAccount),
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
      this.refreshPageContent();
    }
    panelPlugin.sync({ force: isFirstWidth });
  };

  private createPageWork(): PageWork {
    return new PageWork({
      signal: this.signal,
      reportError: (error, context) => this.reportError(error, context),
    });
  }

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
        this.syncPageHelper();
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
    return runCacheRead(waitForPageScope(this.scopeWaiters, scope));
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

    this.openPageScope(
      context.url
        ? createPageScope({
            documentKey: context.documentKey,
            pageUrl: context.url,
            title: context.title ?? "",
          })
        : null,
    );
  }

  /** The next account gets its own item and notes of the same page. */
  private followSignedInAccount = (): void => {
    const userId = this.deps.context.globalLogic.state.user?.id;
    if (!userId || userId === this.accountId) return;
    const hadAccount = this.accountId !== undefined;
    this.accountId = userId;
    if (hadAccount && this.scope) {
      this.openPageScope(createPageScope(this.scope));
    }
  };

  private openPageScope(scope: MobileSidebarPageScope | null): void {
    const { globalLogic } = this.deps.context;
    this.pageWork.cancel();
    cancelPageScopeWaiters(this.scopeWaiters);
    this.latestPageContent = null;
    this.scope = scope;
    globalLogic.setExternalCurrentPage(this.buildExternalPage());
    globalLogic.setViewerStorageReady(false);
    globalLogic.setCurrentContentEntity(undefined);
    this.bridge?.scheduleStatePush();
    if (scope && isLibraryPageUrl(scope.pageUrl)) {
      this.resolvePageScope(scope);
    }
  }

  /**
   * Resolves the page's content entity from its URL, as the in-page code
   * did: the saved entity of the person's library, or the unsaved one with
   * the deterministic id. Then loads the page's notes.
   */
  private resolvePageScope(scope: MobileSidebarPageScope): void {
    const { globalLogic, bgModules } = this.deps.context;
    const showPage = (pageId: string) => {
      scope.pageId = pageId;
      globalLogic.activateViewerContent(pageId, { readyForStorageOps: true });
      settlePageScopeWaiters(this.scopeWaiters, scope);
      this.bridge?.scheduleStatePush();
      if (this.pageHelperReadyDocumentKey === scope.documentKey) {
        this.syncPageHelper();
      }
    };
    this.pageWork.start({
      kind: "resolve",
      context: "mobile-sidebar:resolve-page",
      work: loadPageEntity({
        globalLogic,
        pageInteractions: bgModules.pageInteractions,
        scope,
      }).pipe(
        Effect.flatMap((pageId) =>
          Effect.try({
            try: () => {
              if (pageId) showPage(pageId);
            },
            catch: (error) => error,
          }),
        ),
      ),
    });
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
    this.pageWork.start({
      kind: "savedState",
      context: "mobile-sidebar:refresh-saved-page",
      work: findSavedPage({
        pageInteractions: bgModules.pageInteractions,
        pageUrl: scope.pageUrl,
      }).pipe(
        Effect.flatMap((page) =>
          Effect.try({
            try: () => {
              if (page) this.applySavedPage(scope, page);
            },
            catch: (error) => error,
          }),
        ),
      ),
    });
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
      this.pageWork.start({
        kind: "savedNotes",
        context: "mobile-sidebar:load-saved-notes",
        work: loadAuthoritativePageItems({
          globalLogic,
          scope,
          pageId: savedEntity.id,
        }),
      });
    }
    this.bridge?.scheduleStatePush();
  }

  /**
   * The page helper of the current document listens: it gets the whole
   * page state, and its page content is read for AI.
   */
  private syncPageHelper(): void {
    const bridge = this.bridge;
    if (!bridge) {
      return;
    }
    const context = "mobile-sidebar:push-page-state";
    this.pageWork.start({
      kind: "helperState",
      context,
      work: cacheRead(() => bridge.pushInitialState()).pipe(
        // The content is read also when the page did not take the state.
        Effect.catch((error) =>
          Effect.sync(() => this.reportError(error, context)),
        ),
        Effect.andThen(Effect.sync(() => this.refreshPageContent())),
      ),
    });
  }

  /** Reads the page's content for AI; HTML over the size limit is dropped. */
  private refreshPageContent(): void {
    const scope = this.scope;
    const bridge = this.bridge;
    if (
      !scope ||
      !bridge ||
      this.pageHelperReadyDocumentKey !== scope.documentKey
    ) {
      return;
    }
    this.pageWork.start({
      kind: "content",
      context: "mobile-sidebar:read-page-content",
      work: cacheRead(() => bridge.extractPageContent()).pipe(
        Effect.map(({ html: cleanedHtml, text: innerText }) => {
          this.latestPageContent = {
            documentKey: scope.documentKey,
            content: { cleanedHtml, innerText },
          };
        }),
      ),
    });
  }

  private saveCurrentPage(): Promise<void> {
    const scope = this.getResolvedScope();
    const bridge = this.bridge;
    if (!scope || !bridge) {
      return Promise.reject(new Error("The page is not ready to save"));
    }
    const isCurrentScope = () => this.scope === scope;
    return runCacheRead(
      savePageWithHelper({
        globalLogic: this.deps.context.globalLogic,
        pageHelper: bridge.pageHelper,
        scope,
        isCurrentScope,
      }).pipe(
        Effect.flatMap((savedEntity) =>
          Effect.try({
            try: () => {
              if (savedEntity && isCurrentScope()) {
                this.applySavedPage(scope, savedEntity);
              }
            },
            catch: (error) => error,
          }),
        ),
      ),
    );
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
    this.refreshPageContent();
    events.emitDetached(
      buildAskAiEvent(globalLogic.state, this.getResolvedScope()),
    );
  }

  /**
   * Saves the page without opening a sidebar surface: the panel closes at
   * once unless the save needs the out-of-credits overlay.
   */
  private savePageFromCommand(): void {
    const { globalLogic, events } = this.deps.context;
    const isSameAccount = trackAccount(() => globalLogic.state);
    const save = globalLogic.savePage();
    this.plugins.panel.sync({ force: true });
    void save.catch((error: unknown) => {
      if (error instanceof SaveInsufficientCreditsError) {
        return;
      }
      this.reportError(error, "mobile-sidebar:save-page");
      // The next account does not see a failure of the previous one.
      if (!isSameAccount()) return;
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person asked for this save, so its failure shows also after the view closed.
      events.emitDetached(buildSaveErrorEvent(error));
    });
  }
}
