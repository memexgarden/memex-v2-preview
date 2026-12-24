import { goBackFromViewerHeader } from "./viewer-back-navigation";
import { createViewerInitialState } from "./viewer-initial-state";
import { HERO_PREVIEW_SLUG } from "@/features/demo-mode/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ViewerFileRequest } from "../types";
import { downloadViewerPdfEffect } from "./pdf-download";
import { buildViewerSidebarOpenEvent } from "../utils/viewer-sidebar-adapter";
import {
  getCanonicalViewerContentEntityId,
  shouldUseViewerEntityAsMetadataFallback,
} from "./page-document-helpers";
import { getInitialViewerSidebarOpening } from "./initial-viewer-sidebar";
import {
  claimSharedReaderInvite,
  type SharedReaderInviteClaim,
} from "./shared-reader-invite-claim";
import { autoSaveViewerDocument } from "./viewer-auto-save";
import { applyViewerEntityUpdate } from "./viewer-resolution-updates";
import { loadViewerDocumentEffect } from "./viewer-document-load";
import {
  PDF_ZOOM_DEFAULT_PERCENT,
  getViewerNotesSource,
  isPdfResolution,
  createRef,
} from "./page-model";
import type {
  ViewerResolution,
  ContentViewerPageLogicState,
  ContentViewerPageInputs,
  ViewerNotesSource,
  StateUpdater,
  ContentViewerPageDeps,
} from "./page-model";
import { shouldRerenderHighlightsForSelectorCount } from "../utils/selector-count-change";
import { showViewerBrowserTitle } from "../utils/viewer-browser-title";
import { PdfToolbarPlugin } from "./pdf-toolbar-plugin";

/**
 * Owns the viewer page state: loading the document, auto-saving an unsaved
 * one, the PDF toolbar state and opening the sidebar the route asks for. The
 * page itself remains a renderer over this state.
 */
export class ContentViewerPageLogic extends Logic<
  ContentViewerPageDeps,
  ContentViewerPageLogicState,
  never,
  { pdfToolbar: PdfToolbarPlugin }
> {
  private isStarted = false;
  private stopViewerEntityUpdates: (() => void) | null = null;
  private documentLoadRequest = new LatestRequest(this.signal);
  private autoSaveRequest = new LatestRequest(this.signal);
  lastLoadedDocumentRef = createRef<{
    entityId: string;
    sourceUrl: string;
  } | null>(null);
  readonly localFileInputRef = createRef<HTMLInputElement | null>(null);
  readonly viewerLayoutRef = createRef<HTMLDivElement | null>(null);
  readonly documentSurfaceRef = createRef<HTMLElement | null>(null);
  viewerAuthSessionPromiseRef = createRef<Promise<{
    id: string;
  } | null> | null>(null);
  /** Undefined when the user was still loading. */
  private documentUserId: string | undefined;
  sharedReaderInviteClaimPromiseRef = createRef<SharedReaderInviteClaim | null>(
    null,
  );
  previousSelectorCountRef = createRef(0);
  previousSelectorContentEntityIdRef = createRef<string | null>(null);
  scrolledSelectorIdRef = createRef<string | null>(null);
  viewerSidebarOpenedForEntityIdRef = createRef<string | null>(null);
  viewerAutoSaveRequestKeysRef = createRef(new Set<string>());
  preViewerDocumentTitleRef = createRef<string | null>(null);
  bgModulesRef = createRef(this.currentInputs.context.bgModules);
  globalLogicRef = createRef(this.currentInputs.context.globalLogic);
  eventsRef = createRef(this.currentInputs.context.events);

  constructor(deps: ContentViewerPageDeps) {
    const props = deps.initialInputs;

    super({
      deps,
      initialState: createViewerInitialState(props),
      plugins: {
        pdfToolbar: () =>
          new PdfToolbarPlugin({
            getContext: () => this.currentInputs.context,
          }),
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.documentLoadRequest = new LatestRequest(this.signal);
    this.autoSaveRequest = new LatestRequest(this.signal);
    this.updateContextRefs();
    this.isStarted = true;
    const inputs = this.currentInputs;
    this.setViewerNotesSharedResourceId(inputs.viewerSharedResourceId ?? null);
    this.syncDocumentLoad();
    this.syncAutoSave();
    this.listenForViewerEntityUpdates();
    this.plugins.pdfToolbar.setPdfDrawingColorId(
      inputs.defaultPdfDrawingColorId,
    );
    this.openInitialViewerSidebar();
  }

  protected async onCleanup(): Promise<void> {
    this.isStarted = false;
    this.rememberViewerAuthSession(null);
    this.rememberLoadedDocument(null);
    this.currentInputs.context.globalLogic.setViewerStorageReady(false);
    this.syncBrowserDocumentTitle(null);
  }

  protected onInputsChange(previous: ContentViewerPageInputs): void {
    this.updateContextRefs();
    // Until onInitialize runs it handles the current inputs itself.
    if (!this.isStarted) {
      return;
    }

    const next = this.currentInputs;
    const ownerChanged =
      previous.context.bgModules !== next.context.bgModules ||
      previous.context.globalLogic !== next.context.globalLogic;
    if (ownerChanged) {
      this.rememberViewerAuthSession(null);
      this.rememberSharedReaderInviteClaim(null);
      this.rememberLoadedDocument(null);
      this.viewerAutoSaveRequestKeysRef.current.clear();
    }
    const documentChanged =
      ownerChanged ||
      previous.contentId !== next.contentId ||
      previous.url !== next.url;
    const notesSourceChanged =
      previous.viewerPublicToken !== next.viewerPublicToken ||
      previous.viewerPublicNoteId !== next.viewerPublicNoteId ||
      previous.viewerSharedResourceId !== next.viewerSharedResourceId;
    if (notesSourceChanged) {
      this.rememberLoadedDocument(null);
    }
    if (documentChanged) {
      this.resetDocumentLocalState();
    }
    if (documentChanged || notesSourceChanged) {
      this.setViewerNotesSharedResourceId(next.viewerSharedResourceId ?? null);
    }
    if (documentChanged || previous.selectorId !== next.selectorId) {
      this.resetSelectorNavigation();
    }
    if (
      documentChanged ||
      previous.demoId !== next.demoId ||
      previous.searchParams !== next.searchParams ||
      previous.setSearchParams !== next.setSearchParams ||
      previous.onSavedContentEntityId !== next.onSavedContentEntityId ||
      notesSourceChanged
    ) {
      this.syncDocumentLoad();
    }
    if (
      previous.isRouteUrlImportManaged !== next.isRouteUrlImportManaged ||
      previous.shouldDeferViewerAutoSaveToTranscriptReader !==
        next.shouldDeferViewerAutoSaveToTranscriptReader ||
      previous.viewerPublicToken !== next.viewerPublicToken
    ) {
      this.syncAutoSave();
    }
    if (previous.context.events !== next.context.events) {
      this.listenForViewerEntityUpdates();
    }
    if (previous.defaultPdfDrawingColorId !== next.defaultPdfDrawingColorId) {
      this.plugins.pdfToolbar.setPdfDrawingColorId(
        next.defaultPdfDrawingColorId,
      );
    }
    // The sidebar request is a new object on each render, so this ran
    // after every commit before; the opened key keeps it to one open.
    this.openInitialViewerSidebar();
  }

  private onStateChange(previous: ContentViewerPageLogicState): void {
    const state = this.state;
    if (previous.selectedLocalFile !== state.selectedLocalFile) {
      this.syncDocumentLoad();
    }

    const previousDocument = previous.resolution?.resolvedDocument;
    const nextDocument = state.resolution?.resolvedDocument;
    if (
      previousDocument?.entity.id !== nextDocument?.entity.id ||
      previousDocument?.entity.type !== nextDocument?.entity.type ||
      previousDocument?.sourceUrl !== nextDocument?.sourceUrl
    ) {
      this.syncAutoSave();
    }

    if (
      isPdfResolution(previous.resolution) &&
      !isPdfResolution(state.resolution)
    ) {
      this.plugins.pdfToolbar.resetPdfUi();
    }

    if (
      previous.loadState !== state.loadState ||
      previous.resolution !== state.resolution ||
      previous.viewerNotesSharedResourceId !== state.viewerNotesSharedResourceId
    ) {
      this.openInitialViewerSidebar();
    }
  }

  private updateContextRefs(): void {
    this.bgModulesRef.current = this.currentInputs.context.bgModules;
    this.globalLogicRef.current = this.currentInputs.context.globalLogic;
    this.eventsRef.current = this.currentInputs.context.events;
  }

  getViewerNotesSource(
    inputs: Pick<
      ContentViewerPageInputs,
      "viewerPublicToken" | "viewerPublicNoteId" | "viewerSharedResourceId"
    >,
    state: Pick<ContentViewerPageLogicState, "viewerNotesSharedResourceId">,
  ): ViewerNotesSource {
    return getViewerNotesSource({
      viewerPublicToken: inputs.viewerPublicToken,
      viewerPublicNoteId: inputs.viewerPublicNoteId,
      viewerSharedResourceId: inputs.viewerSharedResourceId,
      viewerNotesSharedResourceId: state.viewerNotesSharedResourceId,
    });
  }

  private resetDocumentLocalState(): void {
    this.setSelectedLocalFile(null);
    this.plugins.pdfToolbar.setPdfZoomPercent(null);
    this.plugins.pdfToolbar.setPdfZoomInput(`${PDF_ZOOM_DEFAULT_PERCENT}`);
    this.plugins.pdfToolbar.rememberPdfZoomPercent(PDF_ZOOM_DEFAULT_PERCENT);
  }

  /** Loads the document of the current route unless it is already shown. */
  private syncDocumentLoad(): void {
    const { contentId, url } = this.currentInputs;
    const alreadyLoadedDocument = this.lastLoadedDocumentRef.current;
    const isSameContentId =
      contentId != null && alreadyLoadedDocument?.entityId === contentId;
    const isSameRawUrl =
      contentId == null &&
      url != null &&
      alreadyLoadedDocument?.sourceUrl === url;
    if (isSameContentId || isSameRawUrl) {
      return;
    }

    this.rememberLoadedDocument(null);
    const userId = this.currentInputs.context.globalLogic.state.user?.id;
    if (userId !== this.documentUserId) {
      this.rememberViewerAuthSession(null);
    }
    this.documentUserId = userId;
    void this.loadViewerDocument(this.documentLoadRequest.start());
  }

  /** Saves the shown document once when it is not saved yet. */
  private syncAutoSave(): void {
    this.autoSaveRequest.cancel();
    autoSaveViewerDocument({
      deps: {
        getContext: () => this.currentInputs.context,
        pageSignal: this.signal,
        rememberLoadedDocument: (document) =>
          this.rememberLoadedDocument(document),
        setResolution: this.setResolution,
      },
      documentUserId: this.documentUserId,
      inputs: this.currentInputs,
      requestKeys: this.viewerAutoSaveRequestKeysRef.current,
      resolution: this.state.resolution,
      startRequest: () => this.autoSaveRequest.start(),
    });
  }

  private listenForViewerEntityUpdates(): void {
    this.stopViewerEntityUpdates?.();
    const unsubscribe = this.currentInputs.context.events.listen?.((event) => {
      if (event.type === "contentViewerEntityUpdated") {
        this.applyViewerEntityUpdate(event.entity);
      }
    });
    this.stopViewerEntityUpdates = unsubscribe
      ? this.registerCleanup(unsubscribe)
      : null;
  }

  private applyViewerEntityUpdate(entity: ContentEntity): void {
    const { contentId, url } = this.currentInputs;
    if (
      shouldUseViewerEntityAsMetadataFallback({
        contentId,
        sourceUrl:
          this.state.resolution?.resolvedDocument.sourceUrl ?? url ?? null,
        entity,
      })
    ) {
      this.setBackendContentEntity(entity);
    }

    this.setResolution((currentResolution) =>
      applyViewerEntityUpdate(currentResolution, entity),
    );
  }

  openMobileSummary = () => {
    const entity = this.state.resolution?.resolvedDocument.entity;
    if (!entity) return;
    const { context, searchParams } = this.currentInputs;
    const threadId = searchParams.get("chatThreadId");
    context.events.emitDetached(
      buildViewerSidebarOpenEvent({
        request: threadId
          ? { kind: "agent-chat", threadId }
          : { kind: "summary" },
        contentEntityId: getCanonicalViewerContentEntityId(entity),
      }),
    );
  };

  // A preview has its content in memory before the sidebar mounts.
  onPreviewSidebarReady = () => {
    if (this.currentInputs.demoId !== HERO_PREVIEW_SLUG) return;
    this.viewerSidebarOpenedForEntityIdRef.current = null;
    this.openInitialViewerSidebar();
  };

  /** Opens the sidebar the route asks for, once per document and source. */
  private openInitialViewerSidebar(): void {
    const opening = getInitialViewerSidebarOpening({
      inputs: this.currentInputs,
      notesSource: this.getViewerNotesSource(this.currentInputs, this.state),
      state: this.state,
    });
    if (
      !opening ||
      this.viewerSidebarOpenedForEntityIdRef.current === opening.key
    ) {
      return;
    }

    this.rememberViewerSidebarOpen(opening.key);
    this.currentInputs.context.events.emitDetached(opening.event);
  }

  private startSharedReaderInviteClaim(token: string): Promise<boolean> | null {
    return claimSharedReaderInvite({
      auth: this.bgModulesRef.current.auth,
      getClaim: () => this.sharedReaderInviteClaimPromiseRef.current,
      logger: this.currentInputs.context.services.logger,
      rememberClaim: (claim) => this.rememberSharedReaderInviteClaim(claim),
      signal: this.signal,
      token,
    });
  }

  private loadViewerDocument = async (
    loadSignal: AbortSignal,
  ): Promise<void> => {
    await runTask({
      name: "loadViewerDocument",
      signal: loadSignal,
      deps: { services: this.currentInputs.context.services },
      task: () =>
        loadViewerDocumentEffect(
          {
            viewer: this,
            inputs: this.currentInputs,
            selectedLocalFile: this.state.selectedLocalFile,
            startSharedReaderInviteClaim: (token) =>
              this.startSharedReaderInviteClaim(token),
          },
          loadSignal,
        ),
    });
  };

  async downloadOriginalPdfFromViewer(): Promise<void> {
    const { resolution, pdfDownloadState } = this.state;
    if (!resolution || pdfDownloadState === "running") {
      return;
    }

    await this.executeTask("pdfDownload", () =>
      downloadViewerPdfEffect({
        context: this.currentInputs.context,
        onDownloaded: () => {
          if (this.state.resolution === resolution)
            this.plugins.pdfToolbar.setIsPdfDownloadMenuOpen(false);
        },
        resolvedDocument: resolution.resolvedDocument,
        signal: this.signal,
      }),
    );
  }

  /**
   * Opens the notes of the shown document with the viewer's notes source,
   * so shared and public notes open from a shared reader.
   */
  openMobileViewerSidebar(
    contentEntityId: string | null | undefined,
    sourceContext: ViewerNotesSource["context"],
  ): void {
    if (contentEntityId == null) {
      return;
    }

    this.plugins.pdfToolbar.closePdfToolbarMenus();
    this.currentInputs.context.events.emitDetached({
      type: "sidebarOpen",
      route: "notes",
      mode: "sidebar",
      forceOpen: true,
      notesContentEntityId: contentEntityId,
      sourceContext,
    });
  }

  goBackFromHeader(isTwitterDocument: boolean, isMobilePhone: boolean): void {
    goBackFromViewerHeader({
      inputs: this.currentInputs,
      isMobilePhone,
      twitterSourceUrl: isTwitterDocument
        ? this.state.resolution?.resolvedDocument.sourceUrl
        : null,
    });
  }

  rememberLoadedDocument(
    document: { entityId: string; sourceUrl: string } | null,
  ): void {
    this.lastLoadedDocumentRef.current = document;
  }

  rememberSharedReaderInviteClaim(claim: SharedReaderInviteClaim | null): void {
    this.sharedReaderInviteClaimPromiseRef.current = claim;
  }

  rememberViewerAuthSession(
    session: Promise<{ id: string } | null> | null,
  ): void {
    this.viewerAuthSessionPromiseRef.current = session;
  }

  resetSelectorNavigation(): void {
    this.scrolledSelectorIdRef.current = null;
    this.viewerSidebarOpenedForEntityIdRef.current = null;
  }

  startSelectorTracking(contentEntityId: string | null): void {
    this.previousSelectorContentEntityIdRef.current = contentEntityId;
    this.previousSelectorCountRef.current = 0;
  }

  rememberViewerSidebarOpen(key: string): void {
    this.viewerSidebarOpenedForEntityIdRef.current = key;
  }

  /** Keep the document identifiable even with the sidebar collapsed. */
  syncBrowserDocumentTitle(documentTitle: string | null | undefined): void {
    this.preViewerDocumentTitleRef.current = showViewerBrowserTitle({
      documentTitle,
      previousTitle: this.preViewerDocumentTitleRef.current,
    });
  }

  scrollToDeepLinkedSelector(params: {
    selectorId: string | null;
    deepLinkedSelectorReady: boolean;
    hasDocumentRendered: boolean;
    isPdfDocument: boolean;
  }): void {
    const { selectorId } = params;
    if (
      !params.hasDocumentRendered ||
      params.isPdfDocument ||
      !selectorId ||
      !params.deepLinkedSelectorReady ||
      this.scrolledSelectorIdRef.current === selectorId
    ) {
      return;
    }

    this.scrolledSelectorIdRef.current = selectorId;
    this.currentInputs.context.events.emitDetached({
      type: "scrollToHighlight",
      contentId: selectorId,
    });
  }

  /** Redraws the highlights when the document gains or changes highlights. */
  rerenderHighlightsForSelectorCount(params: {
    currentViewerContentEntityId: string | null;
    currentViewerSelectorCount: number;
    hasDocumentRendered: boolean;
    isPdfDocument: boolean;
  }): void {
    const { currentViewerContentEntityId, currentViewerSelectorCount } = params;
    if (
      this.previousSelectorContentEntityIdRef.current !==
      currentViewerContentEntityId
    ) {
      this.startSelectorTracking(currentViewerContentEntityId);
    }

    if (
      shouldRerenderHighlightsForSelectorCount({
        hasDocumentRendered: params.hasDocumentRendered,
        isPdfDocument: params.isPdfDocument,
        previousSelectorCount: this.previousSelectorCountRef.current,
        selectorCount: currentViewerSelectorCount,
      })
    ) {
      this.currentInputs.context.events.emitDetached({
        type: "rerenderHighlights",
      });
    }

    this.previousSelectorCountRef.current = currentViewerSelectorCount;
  }

  private update<K extends keyof ContentViewerPageLogicState>(
    key: K,
    update: StateUpdater<ContentViewerPageLogicState[K]>,
  ) {
    const previous = this.state;
    const current = previous[key];
    this.setState({
      [key]:
        typeof update === "function"
          ? (
              update as (
                value: ContentViewerPageLogicState[K],
              ) => ContentViewerPageLogicState[K]
            )(current)
          : update,
    } as Pick<ContentViewerPageLogicState, K>);
    if (this.state !== previous) {
      this.onStateChange(previous);
    }
  }

  setViewerNotesSharedResourceId = (value: StateUpdater<string | null>) =>
    this.update("viewerNotesSharedResourceId", value);
  setLoadState = (value: StateUpdater<TaskState>) =>
    this.update("loadState", value);
  setLoadError = (value: StateUpdater<string | null>) =>
    this.update("loadError", value);
  setFileRequest = (value: StateUpdater<ViewerFileRequest | null>) =>
    this.update("fileRequest", value);
  setBackendContentEntity = (value: StateUpdater<ContentEntity | null>) =>
    this.update("backendContentEntity", value);
  setResolution = (value: StateUpdater<ViewerResolution | null>) =>
    this.update("resolution", value);
  setDocumentRenderCycle = (value: StateUpdater<number>) =>
    this.update("documentRenderCycle", value);
  setSelectedLocalFile = (value: StateUpdater<File | null>) =>
    this.update("selectedLocalFile", value);
  setIsViewerSidebarResizing = (value: StateUpdater<boolean>) =>
    this.update("isViewerSidebarResizing", value);
}
