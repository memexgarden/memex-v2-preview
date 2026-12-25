import { Effect } from "effect";
import { type PageNoteLoad } from "./page-note-load";
import { createReader } from "@/features/core/logic/global-reader";
import type { ThemePreferenceReader } from "@/features/ui-theme/types";
import type {
  LogicPluginFactories,
  TaskName,
} from "@app/common/features/core/logic/logic";
import type { HighlightUserBubbleContext } from "@/features/annotations/types";
import { createRpcServer } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { ExtGlobalUIState } from "../types";
export type { ExtGlobalUIState } from "../types";
import type { SaveContentUnsavedReference } from "@app/common/features/page-interactions/handlers/types";
import type {
  ContentEntity,
  ContentType,
} from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { UIThemeTarget } from "@/features/ui-theme/utils/ui-theme-bootstrap";
import { resolveCurrentContentEntity } from "./content-entity-cache";
import { FullScreenOverlayStore } from "./full-screen-overlay/full-screen-overlay-store";
import { createGlobalUIParts } from "./global-ui-parts";
import { cleanUpGlobalUIParts } from "./global-ui-parts-cleanup";
import {
  createGlobalUIReaderMethods,
  createThemePreferenceReaderMethods,
} from "./global-ui-reader-methods";
import type {
  ExtUIDependencies,
  ExtUIPlugins,
  ExtUIProps,
  ExtUIRemoteInterface,
} from "./global-ui-logic-types";
import { getCurrentPageIcon } from "./current-page-icon";
import { generateGlobalUIContentId } from "./current-page-id";
import type { GlobalUIPluginHost } from "./global-ui-plugin-host";

export type {
  CachedContentEntity,
  NormalizedContentReferences,
} from "../types";
import type { CachedContentEntity } from "@/features/core/utils/content-entity-cache";

export abstract class BaseGlobalUILogic<
  Dependencies extends ExtUIDependencies,
  State extends ExtGlobalUIState,
  EventType extends ExtUIEvent = ExtUIEvent,
  RemoteInterface extends ExtUIRemoteInterface<EventType> =
    ExtUIRemoteInterface<EventType>,
  Plugins extends ExtUIPlugins = ExtUIPlugins,
  Props extends ExtUIProps = ExtUIProps,
> extends LogicWithRPC<
  Dependencies & { initialInputs: Props },
  State,
  EventType,
  RemoteInterface,
  Plugins
> {
  private cleanupRpcServer?: () => void;
  readonly bulkImportProgress = this.select(
    (state) => state.saveContentBulkImportProgress,
    (progress) => (progress?.jobs.length ? progress : null),
  );
  readonly fullScreenOverlayStore = new FullScreenOverlayStore();
  private readonly parts = createGlobalUIParts({
    services: this.deps.services,
    bgModules: this.deps.bgModules,
    plugins: this.plugins,
    events: this.events,
    fullScreenOverlayStore: this.fullScreenOverlayStore,
    getState: () => this.state,
    getSignal: () => this.signal,
    setSharedState: (updates) => this.setSharedState(updates),
    emitSharedEvent: (event) => this.emitSharedEvent(event),
    reportContentProcessingError: (...args) =>
      this.reportContentProcessingError(...args),
    executeTask: (name, task) =>
      this.executeTask(name as TaskName<State>, task),
    shouldSubscribeToContentChanges: (...args) =>
      this.shouldSubscribeToContentChanges(...args),
    saveCurrentPage: (...args) => this.saveCurrentPage(...args),
    getInputs: () => this.currentInputs,
    getPageNoteLoad: (...args) => this.getPageNoteLoad(...args),
    buildSourceContentUnsavedReferenceForNoteSave: (...args) =>
      this.buildSourceContentUnsavedReferenceForNoteSave(...args),
    clearSourceContentUnsavedReferenceForNoteSave: (...args) =>
      this.clearSourceContentUnsavedReferenceForNoteSave(...args),
    generateContentId: (...args) => this.generateContentId(...args),
    getThemeApplicationTarget: (...args) =>
      this.getThemeApplicationTarget(...args),
    restartRpcServer: (...args) => this.restartRpcServer(...args),
  });
  readonly showFullScreenOverlay = this.parts.overlays.showFullScreenOverlay;
  readonly hideFullScreenOverlay = this.parts.overlays.hideFullScreenOverlay;
  readonly showReadOnlyDemoAccountOverlay =
    this.parts.overlays.showReadOnlyDemoAccountOverlay;
  readonly showCurrentWindowTabImportOverlay =
    this.parts.overlays.showCurrentWindowTabImportOverlay;
  readonly openVideoMiniPlayer = this.parts.overlays.openVideoMiniPlayer;
  readonly registerOverlay = this.parts.overlays.registerOverlay;
  readonly unregisterOverlay = this.parts.overlays.unregisterOverlay;
  readonly getOverlayZIndex = this.parts.overlays.getOverlayZIndex;
  readonly shouldHandleEscape = this.parts.overlays.shouldHandleEscape;
  readonly saveUnsavedContentEntity =
    this.parts.pageSave.saveUnsavedContentEntity;
  readonly savePage = this.parts.pageSave.savePage;
  readonly clearOptimisticSavedContentEntityIds =
    this.parts.pageSave.clearOptimisticSavedContentEntityIds;
  readonly stageCurrentPageDelete = this.parts.pageSave.stageCurrentPageDelete;
  readonly showDeletePageConfirmation =
    this.parts.pageSave.showDeletePageConfirmation;
  readonly cancelPageDelete = this.parts.pageSave.cancelPageDelete;
  readonly confirmPageDelete = this.parts.pageSave.confirmPageDelete;
  readonly whenDeferredBootReleased = this.parts.boot.whenDeferredBootReleased;
  readonly syncEntitlementsState =
    this.parts.entitlements.syncEntitlementsState;
  readonly refreshEntitlementsOnce =
    this.parts.entitlements.refreshEntitlementsOnce;
  readonly refreshEntitlementsFromSourceOfTruth =
    this.parts.entitlements.refreshEntitlementsFromSourceOfTruth;
  readonly requestUpgradeFlow = this.parts.entitlements.requestUpgradeFlow;
  readonly ensureCreditsOrPromptUpgrade =
    this.parts.entitlements.ensureCreditsOrPromptUpgrade;
  readonly setUsageEntitlement = this.parts.entitlements.setUsageEntitlement;
  readonly setActiveEditorId = this.parts.editors.setActiveEditorId;
  readonly getActiveEditor = this.parts.editors.getActiveEditor;
  readonly getEditor = this.parts.editors.getEditor;
  readonly getEditorRefs = this.parts.editors.getEditorRefs;
  readonly enqueuePendingEditorCommand =
    this.parts.editors.enqueuePendingEditorCommand;
  readonly getPendingEditorCommands =
    this.parts.editors.getPendingEditorCommands;
  readonly acknowledgePendingEditorCommands =
    this.parts.editors.acknowledgePendingEditorCommands;
  readonly hasPendingEditorCommands =
    this.parts.editors.hasPendingEditorCommands;
  readonly registerEditor = this.parts.editors.registerEditor;
  readonly waitForEditor = this.parts.editors.waitForEditor;
  readonly loadNotesForContentId = this.parts.notesLoad.loadNotesForContentId;
  readonly saveNoteToPage = this.parts.annotationSaveQueue.saveNoteToPage;
  readonly setNotePrivate = this.parts.noteActions.setNotePrivate;
  readonly deleteAnnotation = this.parts.noteActions.deleteAnnotation;
  readonly setPendingSearchEntry = this.parts.urlImports.setPendingSearchEntry;
  readonly removePendingSearchEntry =
    this.parts.urlImports.removePendingSearchEntry;
  readonly importDashboardUrls = this.parts.urlImports.importDashboardUrls;
  readonly clearWebsiteAuthentication =
    this.parts.urlImports.clearWebsiteAuthentication;
  readonly loadPersistedUIState = this.parts.preferences.loadPersistedUIState;
  readonly toggleColorTheme = this.parts.preferences.toggleColorTheme;
  readonly registerReaderDocumentPagePart =
    this.parts.viewer.registerReaderDocumentPagePart;
  readonly getReaderDocumentPagePart =
    this.parts.viewer.getReaderDocumentPagePart;
  readonly reconcileContentEntityTagCache =
    this.parts.viewer.reconcileContentEntityTagCache;
  readonly activateViewerContent = this.parts.viewer.activateViewerContent;
  readonly setViewerStorageReady = this.parts.viewer.setViewerStorageReady;
  readonly removeViewerSelectorFromCache =
    this.parts.viewer.removeViewerSelectorFromCache;
  readonly applyViewerBridgeState = this.parts.viewer.applyViewerBridgeState;
  readonly setCurrentUser = this.parts.hostUpdates.setCurrentUser;
  readonly acceptAuthenticatedUser =
    this.parts.hostUpdates.acceptAuthenticatedUser;
  readonly markAuthReady = this.parts.hostUpdates.markAuthReady;
  readonly setColorTheme = this.parts.hostUpdates.setColorTheme;
  readonly attachShadowRoot = this.parts.hostUpdates.attachShadowRoot;
  readonly setPermissionRequestVisible =
    this.parts.hostUpdates.setPermissionRequestVisible;
  readonly setSidebarOpen = this.parts.hostUpdates.setSidebarOpen;
  readonly setCurrentContentEntity =
    this.parts.hostUpdates.setCurrentContentEntity;
  readonly applyHostColorTheme = this.parts.hostUpdates.applyHostColorTheme;
  readonly showKindleImportLoginComplete =
    this.parts.hostUpdates.showKindleImportLoginComplete;
  readonly showKindleImportNotebookSyncButton =
    this.parts.hostUpdates.showKindleImportNotebookSyncButton;
  readonly dismissKindleImportLoginComplete =
    this.parts.hostUpdates.dismissKindleImportLoginComplete;
  readonly setTwitterBotDashboardViewer =
    this.parts.hostUpdates.setTwitterBotDashboardViewer;
  readonly completeWebsiteAuthentication =
    this.parts.hostUpdates.completeWebsiteAuthentication;
  readonly setTwitterClaimDashboardNotice =
    this.parts.hostUpdates.setTwitterClaimDashboardNotice;
  readonly markWebsiteAuthenticated =
    this.parts.hostUpdates.markWebsiteAuthenticated;
  readonly applyPricingOnboardingCompletion =
    this.parts.hostUpdates.applyPricingOnboardingCompletion;
  readonly setVisitedSharedLinks = this.parts.hostUpdates.setVisitedSharedLinks;
  readonly updateOnboardingPath = this.parts.hostUpdates.updateOnboardingPath;
  readonly setExternalCurrentPage =
    this.parts.hostUpdates.setExternalCurrentPage;
  readonly getExternalCurrentPage =
    this.parts.hostUpdates.getExternalCurrentPage;
  readonly handleBeforeUnload = this.parts.tabGuards.handleBeforeUnload;
  readonly runWithTabBlocking = this.parts.tabGuards.runWithTabBlocking;
  readonly checkExtensionValidity = this.parts.tabGuards.checkExtensionValidity;
  readonly uploadImage = this.parts.imageUpload.uploadImage;
  readonly getCurrentUser = this.parts.userState.getCurrentUser;
  readonly refreshGlobalState = this.parts.globalLoad.refreshGlobalState;
  readonly applyViewerBridgePluginState =
    this.parts.viewer.applyViewerBridgePluginState;
  readonly setColorThemePreference =
    this.parts.preferences.setColorThemePreference;
  readonly refreshContentEntities =
    this.parts.contentRefresh.refreshContentEntities;
  readonly removePendingUrlImportByFailedInboxId =
    this.parts.urlImports.removePendingUrlImportByFailedInboxId;
  readonly getPendingUrlImportTrigger =
    this.parts.urlImports.getPendingUrlImportTrigger;
  readonly loadUnsavedAnnotationSavesFromLocalStorage =
    this.parts.annotationSaveQueue.loadUnsavedAnnotationSavesFromLocalStorage;
  readonly retryUnsavedAnnotationSaves =
    this.parts.annotationSaveQueue.retryUnsavedAnnotationSaves;
  readonly releaseDeferredBootBundle =
    this.parts.boot.releaseDeferredBootBundle;
  readonly loadLibraryResourcesIntoGlobalCache =
    this.parts.boot.loadLibraryResourcesIntoGlobalCache;
  readonly hydrateCurrentUserPublicProfile =
    this.parts.publicProfiles.hydrateCurrentUserPublicProfile;
  readonly cachePublicUserProfiles =
    this.parts.publicProfiles.cachePublicUserProfiles;
  readonly cachePublicUserProfile =
    this.parts.publicProfiles.cachePublicUserProfile;
  readonly clearPublicUserProfileCache =
    this.parts.publicProfiles.clearPublicUserProfileCache;
  readonly loadPublicUserProfileById =
    this.parts.publicProfiles.loadPublicUserProfileById;
  readonly loadPublicUserProfilesByIds =
    this.parts.publicProfiles.loadPublicUserProfilesByIds;
  readonly hydrateSaveContentBulkImportProgressFromCache =
    this.parts.bulkImportCache.hydrateSaveContentBulkImportProgressFromCache;
  readonly toggleSaveContentBulkImportFailures =
    this.parts.bulkImportCache.toggleSaveContentBulkImportFailures;
  readonly hideSaveContentBulkImportProgress =
    this.parts.bulkImportCache.hideSaveContentBulkImportProgress;
  readonly addContentEntitiesToCache =
    this.parts.contentCache.addContentEntitiesToCache;
  readonly addContentEntitiesAndReferencesToCache =
    this.parts.contentCache.addContentEntitiesAndReferencesToCache;
  readonly replaceContentEntityCache =
    this.parts.contentCache.replaceContentEntityCache;
  readonly addTempImageContentToCache =
    this.parts.contentCache.addTempImageContentToCache;
  readonly mergeReferencesByContentEntityId =
    this.parts.contentCache.mergeReferencesByContentEntityId;
  readonly hydrateAnnotationReferencesIntoCache =
    this.parts.contentCache.hydrateAnnotationReferencesIntoCache;
  readonly showSaveNotification =
    this.parts.saveNotification.showSaveNotification;
  readonly setSaveNotificationInteraction =
    this.parts.saveNotification.setSaveNotificationInteraction;
  readonly openSaveNotificationTagPicker =
    this.parts.saveNotification.openSaveNotificationTagPicker;
  readonly closeSaveNotificationTagPicker =
    this.parts.saveNotification.closeSaveNotificationTagPicker;
  readonly selectSaveNotificationTag =
    this.parts.saveNotification.selectSaveNotificationTag;
  readonly openAddCreditsFromReminder =
    this.parts.saveNotification.openAddCreditsFromReminder;
  readonly hideSaveNotification =
    this.parts.saveNotification.hideSaveNotification;
  readonly reader = createReader(
    this,
    createGlobalUIReaderMethods({ parts: this.parts, plugins: this.plugins }),
  );
  constructor(
    deps: Dependencies & { initialInputs: Props; initialState: State },
  ) {
    let host: GlobalUIPluginHost;
    super({
      deps,
      initialState: deps.initialState,
      plugins: deps.createPluginFactories({
        deps,
        getHost: () => host,
      }) as LogicPluginFactories<Dependencies, Plugins>,
    });
    host = {
      getState: () => this.state,
      setSharedState: (updates) => this.setSharedState(updates),
      events: this.events,
      plugins: this.plugins,
      runWithTabBlocking: this.runWithTabBlocking,
      loadLibraryResourcesIntoGlobalCache:
        this.loadLibraryResourcesIntoGlobalCache,
      isActionAllowed: (...args) => this.isActionAllowed(...args),
      checkExtensionValidity: this.checkExtensionValidity,
      deleteAnnotation: this.deleteAnnotation,
      hasReaderDocument: this.parts.viewer.hasReaderDocument,
      getExternalCurrentPage: this.getExternalCurrentPage,
      applyTrackedOnboardingPath:
        this.parts.hostUpdates.applyTrackedOnboardingPath,
      getHighlightUserBubbleContext: () => this.getHighlightUserBubbleContext(),
      isPageReadyForStorageOps: () => {
        const readinessHost = this as {
          isPageReadyForStorageOps?: () => boolean;
        };
        return readinessHost.isPageReadyForStorageOps?.() ?? true;
      },
    };
  }

  protected abstract getHighlightUserBubbleContext(): HighlightUserBubbleContext;

  /** The state that drops the content of an account that ends. */
  protected getStateWithoutAccountContent(): Partial<ExtGlobalUIState> {
    return {};
  }

  /**
   * Simply acts as a local way to get around the type strictness of the base logic
   */
  private setSharedState(updates: Partial<ExtGlobalUIState>): void {
    const accountChanges =
      "user" in updates && updates.user?.id !== this.state.user?.id;
    if (accountChanges) {
      if (this.state.user) {
        this.parts.currentUserLoad.invalidateBootRead();
        this.emitSharedEvent({ type: "clearErrors" });
        this.parts.overlays.closeDialogOfEarlierAccount();
      }
      this.parts.boot.resetLibrary();
      this.parts.contentCache.cancelPendingReads();
      this.parts.publicProfiles.cancelPendingReads();
      updates = {
        currentUserPublicProfileLoadState: "pristine",
        currentUserPublicProfileLoadError: null,
        ...(this.state.user && {
          // A save of the earlier account must not stay in the search list.
          pendingSearchEntries: {},
          accountChangeCount: this.state.accountChangeCount + 1,
          ...this.getStateWithoutAccountContent(),
        }),
        ...updates,
      };
    }
    this.setState(updates as Partial<State>);
    // The purchase compares its account with the state, so it goes on last.
    if (accountChanges) this.parts.overlays.endUpgradeResultWait();
  }

  private reportContentProcessingError(error: unknown, context: string): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }

  /**
   * Simply acts as a local way to get around the type strictness of the base logic
   */
  private emitSharedEvent(event: ExtUIEvent): void {
    this.events.emitDetached(event as EventType);
  }

  saveCurrentPage = async (): Promise<void> => {};

  protected runContentEntitySaveProcess =
    this.parts.pageSave.runContentEntitySaveProcess;

  protected getThemeApplicationTarget(): UIThemeTarget {
    return document;
  }

  /** Serves the remote interface of this Logic again. */
  private restartRpcServer(): void {
    if (this.cleanupRpcServer) {
      this.cleanupRpcServer();
    }
    this.cleanupRpcServer = createRpcServer(this.deps.rpcTransport, this);
  }

  protected onInitialize(): Promise<void> {
    // A restart retains the user and can skip the global load.
    if (this.state.loadState === "success") {
      this.parts.backgroundListeners.setupBackgroundListeners();
    }
    if (this.state.user) this.refreshContentChangesSubscription();
    return this.parts.globalLoad.initializeGlobalState();
  }

  protected async onCleanup() {
    this.parts.currentUserLoad.invalidateBootRead();
    cleanUpGlobalUIParts({
      parts: this.parts,
      cleanupRpcServer: () => this.cleanupRpcServer?.(),
    });
    this.cleanupRpcServer = undefined;
  }

  /**
   * Subclasses can override this to add extra gating conditions before
   * subscribing to Realtime content changes, and call
   * `refreshContentChangesSubscription` when those conditions change.
   */
  protected shouldSubscribeToContentChanges(): boolean {
    return true;
  }

  /** Re-evaluates the content-changes Realtime subscription of this tab. */
  protected readonly refreshContentChangesSubscription =
    this.parts.contentChanges.refreshContentChangesSubscription;
  protected readonly setUserEntitlementsState =
    this.parts.entitlements.setUserEntitlementsState;
  protected readonly withTabBlockingEffect =
    this.parts.tabGuards.withTabBlockingEffect;
  protected readonly hasInFlightSourceContentSave =
    this.parts.noteReferences.hasInFlightSourceContentSave;

  getCurrentPageIcon = getCurrentPageIcon;

  readonly themePreferenceReader: ThemePreferenceReader = createReader(
    this,
    createThemePreferenceReaderMethods(this.parts),
  );

  protected getPageNoteLoad(
    _contentId: string,
    _force?: boolean,
  ): PageNoteLoad | undefined {
    return undefined;
  }

  isActionAllowed = this.parts.entitlements.isActionAllowed;

  generateContentId = (contentType: ContentType) =>
    generateGlobalUIContentId({
      contentType,
      deps: this.deps,
      externalCurrentPage: this.getExternalCurrentPage(),
    });

  protected resolveCurrentContentEntity(): CachedContentEntity | undefined {
    return resolveCurrentContentEntity(this.state);
  }

  protected buildSourceContentUnsavedReferenceForNoteSave(
    targetContentId: ContentEntity["id"],
  ): Effect.Effect<SaveContentUnsavedReference | undefined, unknown> {
    return Effect.sync(() =>
      this.parts.noteReferences.buildSourceContentUnsavedReferenceForNoteSave(
        targetContentId,
      ),
    );
  }

  protected clearSourceContentUnsavedReferenceForNoteSave(
    _targetContentId: ContentEntity["id"],
  ): void {}
}
