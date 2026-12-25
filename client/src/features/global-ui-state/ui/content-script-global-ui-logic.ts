import { Effect } from "effect";
import { getUIFrontendRuntime } from "@/features/core/live/ui/frontend-app-runtime";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { HighlightUserBubbleContext } from "@/features/annotations/types";
import type { ContentScriptEvent } from "@/features/core/live/content-script/events";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { BaseGlobalUILogic } from "./base-global-ui-logic";
import { getBaseGlobalUIInitialState } from "./global-ui-initial-state";
import type {
  ContentScriptGlobalUIState,
  ContentScriptPlugins,
  Dependencies,
  Props,
} from "./content-script-logic-types";
export type {
  ContentScriptGlobalUIState,
  ContentScriptPlugins,
  Dependencies,
  Props,
} from "./content-script-logic-types";
import { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SaveContentUnsavedReference } from "@app/common/features/page-interactions/handlers/types";
import { mapImageContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { UIThemeTarget } from "@/features/ui-theme/utils/ui-theme-bootstrap";
import { type PageNoteLoad } from "./page-note-load";
import { formatSavePageErrorMessage } from "./content-script-save-helpers";
import type { MobilePageHelperContentScriptInterface } from "@/features/in-page-ui/ui/page-helper/types";
import { createContentScriptParts } from "./content-script-parts";

export class ContentScriptGlobalUILogic extends BaseGlobalUILogic<
  Dependencies,
  ContentScriptGlobalUIState,
  ContentScriptEvent,
  ContentScriptRemoteInterface,
  ContentScriptPlugins,
  Props
> {
  protected getHighlightUserBubbleContext(): HighlightUserBubbleContext {
    return {
      app: getUIFrontendRuntime(this.deps).app,
      services: this.deps.services,
      bgModules: this.deps.bgModules,
      events: this.events,
      globalLogic: this,
      globalState: this.state,
      uiCapabilities: this.deps.uiCapabilities,
    };
  }

  private readonly contentScriptParts = createContentScriptParts({
    services: this.deps.services,
    bgModules: this.deps.bgModules,
    pageHelperMode: this.deps.pageHelperMode,
    plugins: this.plugins,
    events: this.events,
    getState: () => this.state,
    setState: (updates) => this.setState(updates),
    getSignal: () => this.signal,
    getInputs: () => this.currentInputs,
    subscribe: (...args) => this.subscribe(...args),
    resolveCurrentContentEntity: () => this.resolveCurrentContentEntity(),
    isActionAllowed: (...args) => this.isActionAllowed(...args),
    setPendingSearchEntry: (...args) => this.setPendingSearchEntry(...args),
    removePendingSearchEntry: (...args) =>
      this.removePendingSearchEntry(...args),
    checkExtensionValidity: () => this.checkExtensionValidity(),
    runContentEntitySaveProcess: (...args) =>
      this.runContentEntitySaveProcess(...args),
    withTabBlockingEffect: (work) => this.withTabBlockingEffect(work),
    refreshEntitlementsOnce: () => this.refreshEntitlementsOnce(),
    hasInFlightSourceContentSave: (...args) =>
      this.hasInFlightSourceContentSave(...args),
    loadNotesForContentId: (...args) => this.loadNotesForContentId(...args),
    setUserEntitlementsState: (...args) =>
      this.setUserEntitlementsState(...args),
    showSaveNotification: (...args) => this.showSaveNotification(...args),
    generateContentId: (...args) => this.generateContentId(...args),
    uploadImage: (...args) => this.uploadImage(...args),
  });

  remoteInterface: ContentScriptRemoteInterface =
    this.contentScriptParts.remoteInterface;
  private unsubscribeSaveCurrentPageListener: (() => void) | null = null;
  protected getThemeApplicationTarget(): UIThemeTarget {
    return this.state.shadowRoot ?? null;
  }

  protected override shouldSubscribeToContentChanges(): boolean {
    return (
      this.state.isSidebarOpen === true ||
      this.fullScreenOverlayStore.getSnapshot() != null
    );
  }

  constructor(deps: Dependencies & { initialInputs: Props }) {
    const baseState = getBaseGlobalUIInitialState(deps.initialInputs);
    super({
      ...deps,
      initialState: {
        ...baseState,
        csLoadState: "pristine",
        tabId: null,
        tabLoadState: "pristine",
        refreshState: "pristine",
        refreshError: null,
        pageReadyForStorageOps: false,
        shadowRoot: undefined,
        extensionInvalidated: false,
      },
    });
    if (deps.pageHelperMode) {
      // The page has no entitlements: saves that cost credits are
      // checked where they are served.
      this.isActionAllowed = () => true;
    }
  }

  isPageReadyForStorageOps(): boolean {
    return this.state.pageReadyForStorageOps === true;
  }

  private initialPageInfoLoadSkipped = false;

  setInitialPageInfoLoadSkipped(skipPageInfoLoad: boolean): void {
    this.initialPageInfoLoadSkipped = skipPageInfoLoad;
  }

  private initialDocumentTitle?: string;

  setDocumentTitle(documentTitle: string): void {
    this.initialDocumentTitle = documentTitle;
  }

  protected async onInitialize(): Promise<void> {
    if (this.deps.pageHelperMode) {
      this.initializePageHelper();
      return;
    }
    this.contentScriptParts.pageLoad.startPageRequests();
    this.setupContentChangesVisibilityListeners();
    const signal = this.signal;
    await this.executeTask("refresh", () =>
      Effect.gen({ self: this }, function* () {
        yield* Effect.tryPromise({
          try: () => this.refreshGlobalState(),
          catch: (error) => error,
        });
        if (signal.aborted || this.initialPageInfoLoadSkipped) return;
        this.contentScriptParts.pageLoad.setupURLChangeListener();
        this.registerCleanup(
          this.contentScriptParts.pageLoad.followSignedInAccount(),
        );
        this.setupSaveCurrentPageListener();
        const page = this.contentScriptParts.pageLoad.beginPageLoad();
        if (page)
          yield* this.contentScriptParts.pageLoad.loadCurrentPageEffect(
            this.initialDocumentTitle,
            page,
          );
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            this.contentScriptParts.pageLoad.updatePageReadyForStorageOps(
              false,
              {
                csLoadState: "error",
                csLoadError:
                  error instanceof Error ? error.message : String(error),
              },
            );
            this.deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "cs-initialize-failed",
                errorClass: "yellow",
              },
            });
          }),
        ),
      ),
    );
  }

  private setupContentChangesVisibilityListeners(): void {
    let lastIsSidebarOpen = Boolean(this.state.isSidebarOpen);
    this.registerCleanup(
      this.subscribe(() => {
        const nextIsSidebarOpen = Boolean(this.state.isSidebarOpen);
        if (nextIsSidebarOpen === lastIsSidebarOpen) {
          return;
        }
        lastIsSidebarOpen = nextIsSidebarOpen;
        if (!this.signal.aborted) {
          this.refreshContentChangesSubscription();
        }
      }),
    );
    this.registerCleanup(
      this.fullScreenOverlayStore.subscribe(() => {
        if (!this.signal.aborted) {
          this.refreshContentChangesSubscription();
        }
      }),
    );
  }

  /**
   * The global and page state come from the sidebar view, so the loads
   * count as done. A new URL drops this page's state until the sidebar
   * view pushes the next page's.
   */
  private initializePageHelper(): void {
    this.setState({ loadState: "success", csLoadState: "success" });
    this.listen(this.events, (event) => {
      if (event.type === "page_urlChanged") {
        this.contentScriptParts.pageLoad.resetPageStateForNavigation();
      }
    });
  }

  /**
   * The id of an image the page uploads, such as a video screenshot. The
   * mobile page helper's sidebar view accepts only image ids it handed
   * out; elsewhere the id follows the image bytes.
   */
  async generateImageContentId(bytesBase64: string): Promise<string> {
    if (this.deps.pageHelperMode) {
      return this.generateContentId("image");
    }
    return mapImageContentIdDeterministic({ bytesBase64 });
  }

  /** What the mobile page helper serves the sidebar view. */
  readonly pageHelperContentScript: MobilePageHelperContentScriptInterface = {
    getCurrentPageData: () =>
      this.deps.services.contentExtraction.getPageEntityData(),
    extractPageContent: async () =>
      this.deps.services.contentExtraction.getCurrentPageContent(),
    getCurrentPageSaveRequest: async () => {
      const currentContentEntity = this.resolveCurrentContentEntity();
      if (!currentContentEntity) {
        throw new Error("The page has no current content entity");
      }
      return runBoundaryEffect(
        this.contentScriptParts.pageSave.buildCurrentPageSaveRequest({
          currentContentEntity,
        }),
      );
    },
    anchorAndScrollToSelector: ({ contentId }) =>
      this.plugins.highlightAnchoring.anchorAndScrollToSelector(contentId),
  };

  protected async onCleanup() {
    await super.onCleanup();
    this.contentScriptParts.pageLoad.stopURLChangeListener();
    this.unsubscribeSaveCurrentPageListener?.();
    this.unsubscribeSaveCurrentPageListener = null;
  }

  private setupSaveCurrentPageListener() {
    if (this.unsubscribeSaveCurrentPageListener) {
      return;
    }

    this.unsubscribeSaveCurrentPageListener = this.events.listen((e) => {
      if (e.type !== "saveCurrentPage") {
        return;
      }

      return this.saveCurrentPage();
    });
  }

  protected override getPageNoteLoad(
    contentId: string,
    force?: boolean,
  ): PageNoteLoad | undefined {
    return this.contentScriptParts.pageLoad.getPageNoteLoad(contentId, force);
  }

  protected buildSourceContentUnsavedReferenceForNoteSave(
    targetContentId: ContentEntity["id"],
  ): Effect.Effect<SaveContentUnsavedReference | undefined, unknown> {
    return this.contentScriptParts.pageSave.buildSourceContentUnsavedReferenceForNoteSave(
      targetContentId,
    );
  }

  saveCurrentPageAndWait = async () => {
    if (this.checkExtensionValidity()) {
      return;
    }
    if (!this.isPageReadyForStorageOps()) {
      return;
    }
    try {
      return await runBoundaryEffect(
        this.contentScriptParts.pageSave.runCurrentPageSave({
          awaitResult: true,
          blockTab: true,
          responseMode: "content",
        }),
      );
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the page save runs to the end after cleanup, so its failure is still reported.
      this.events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: formatSavePageErrorMessage(error),
      });
      throw error;
    }
  };

  saveCurrentPage = async () => {
    if (this.checkExtensionValidity()) {
      return;
    }
    if (!this.isPageReadyForStorageOps()) {
      return;
    }
    try {
      await runBoundaryEffect(
        this.contentScriptParts.pageSave.runCurrentPageSave({
          awaitResult: this.resolveCurrentContentEntity()?.type !== "youtube",
          blockTab: false,
          responseMode: "receipt",
        }),
      );
    } catch {
      return;
    }
  };
}
