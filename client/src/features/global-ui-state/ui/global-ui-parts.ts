import { ClosedViewUpdates } from "@/features/core/utils/closed-view-updates";
import { DeletedContent } from "../utils/deleted-content";
import type { GlobalUIHost, GlobalUILinks } from "./global-ui-host";
import { GlobalUIOverlayController } from "./global-ui-overlay-controller";
import { GlobalUISaveNotificationController } from "./global-ui-save-notification-controller";
import { GlobalUIContentCacheController } from "./global-ui-content-cache-controller";
import { GlobalUIBulkImportProgressController } from "./global-ui-bulk-import-progress-controller";
import { GlobalUIBulkImportCacheController } from "./global-ui-bulk-import-cache-controller";
import { GlobalUIContentChangesController } from "./global-ui-content-changes-controller";
import { GlobalUIContentProcessingController } from "./global-ui-content-processing-controller";
import { GlobalUIPublicProfilesController } from "./global-ui-public-profiles-controller";
import { GlobalUIPageSaveController } from "./global-ui-page-save-controller";
import { GlobalUICurrentUserLoadController } from "./global-ui-current-user-load-controller";
import { GlobalUIBootController } from "./global-ui-boot-controller";
import { GlobalUIEntitlementsController } from "./global-ui-entitlements-controller";
import { GlobalUIEditorsController } from "./global-ui-editors-controller";
import { GlobalUINotesLoadController } from "./global-ui-notes-load-controller";
import { GlobalUINoteReferencesController } from "./global-ui-note-references-controller";
import { GlobalUIOptimisticNotesController } from "./global-ui-optimistic-notes-controller";
import { GlobalUINoteSaveRequestController } from "./global-ui-note-save-request-controller";
import { GlobalUIAnnotationSaveQueueController } from "./global-ui-annotation-save-queue-controller";
import { GlobalUIUnsavedNotesController } from "./global-ui-unsaved-notes-controller";
import { GlobalUINoteActionsController } from "./global-ui-note-actions-controller";
import { GlobalUIBackgroundListenersController } from "./global-ui-background-listeners-controller";
import { GlobalUIUrlImportsController } from "./global-ui-url-imports-controller";
import { GlobalUIContentRefreshController } from "./global-ui-content-refresh-controller";
import { GlobalUIPreferencesController } from "./global-ui-preferences-controller";
import { GlobalUIViewerController } from "./global-ui-viewer-controller";
import { GlobalUIHostUpdatesController } from "./global-ui-host-updates-controller";
import { GlobalUITabGuardsController } from "./global-ui-tab-guards-controller";
import { GlobalUIImageUploadController } from "./global-ui-image-upload-controller";
import { GlobalUIUserStateController } from "./global-ui-user-state-controller";
import { GlobalUIGlobalLoadController } from "./global-ui-global-load-controller";

/** The parts that BaseGlobalUILogic delegates to. */
export type GlobalUIParts = {
  overlays: GlobalUIOverlayController;
  saveNotification: GlobalUISaveNotificationController;
  contentCache: GlobalUIContentCacheController;
  bulkImport: GlobalUIBulkImportProgressController;
  bulkImportCache: GlobalUIBulkImportCacheController;
  contentChanges: GlobalUIContentChangesController;
  contentProcessing: GlobalUIContentProcessingController;
  publicProfiles: GlobalUIPublicProfilesController;
  pageSave: GlobalUIPageSaveController;
  currentUserLoad: GlobalUICurrentUserLoadController;
  boot: GlobalUIBootController;
  entitlements: GlobalUIEntitlementsController;
  editors: GlobalUIEditorsController;
  notesLoad: GlobalUINotesLoadController;
  noteReferences: GlobalUINoteReferencesController;
  optimisticNotes: GlobalUIOptimisticNotesController;
  noteSaveRequest: GlobalUINoteSaveRequestController;
  annotationSaveQueue: GlobalUIAnnotationSaveQueueController;
  unsavedNotes: GlobalUIUnsavedNotesController;
  noteActions: GlobalUINoteActionsController;
  backgroundListeners: GlobalUIBackgroundListenersController;
  urlImports: GlobalUIUrlImportsController;
  contentRefresh: GlobalUIContentRefreshController;
  preferences: GlobalUIPreferencesController;
  viewer: GlobalUIViewerController;
  hostUpdates: GlobalUIHostUpdatesController;
  tabGuards: GlobalUITabGuardsController;
  imageUpload: GlobalUIImageUploadController;
  userState: GlobalUIUserStateController;
  globalLoad: GlobalUIGlobalLoadController;
};

/**
 * Creates the parts and links the members that one part calls on another.
 * A link calls the part when it runs, so the order of the parts does not
 * matter.
 */
export function createGlobalUIParts(host: GlobalUIHost): GlobalUIParts {
  const links: GlobalUILinks = {
    addAnnotationAwaitingReadConfirmation: (...args) =>
      parts.optimisticNotes.addAnnotationAwaitingReadConfirmation(...args),
    addContentEntitiesToCache: (...args) =>
      parts.contentCache.addContentEntitiesToCache(...args),
    applyContentEntityChanges: (...args) =>
      parts.contentRefresh.applyContentEntityChanges(...args),
    applyCurrentUserPublicProfile: (...args) =>
      parts.publicProfiles.applyCurrentUserPublicProfile(...args),
    applyOptimisticNoteToCache: (...args) =>
      parts.optimisticNotes.applyOptimisticNoteToCache(...args),
    applyQueuedAnnotationSaveOptimisticState: (...args) =>
      parts.optimisticNotes.applyQueuedAnnotationSaveOptimisticState(...args),
    applySaveContentBulkImportProgressItems: (...args) =>
      parts.bulkImport.applySaveContentBulkImportProgressItems(...args),
    applySavedUnsavedReferenceEntities: (...args) =>
      parts.noteReferences.applySavedUnsavedReferenceEntities(...args),
    bootstrapCurrentUserState: (...args) =>
      parts.boot.bootstrapCurrentUserState(...args),
    buildOptimisticNoteEntity: (...args) =>
      parts.optimisticNotes.buildOptimisticNoteEntity(...args),
    buildReferencedContentUnsavedReferences: (...args) =>
      parts.noteReferences.buildReferencedContentUnsavedReferences(...args),
    buildSelectorUnsavedReferences: (...args) =>
      parts.noteReferences.buildSelectorUnsavedReferences(...args),
    cachePublicUserProfiles: (...args) =>
      parts.publicProfiles.cachePublicUserProfiles(...args),
    checkExtensionValidity: (...args) =>
      parts.tabGuards.checkExtensionValidity(...args),
    confirmReadAnnotations: (...args) =>
      parts.contentCache.confirmReadAnnotations(...args),
    collectReferencedSelectorsFromReferenceIds: (...args) =>
      parts.noteReferences.collectReferencedSelectorsFromReferenceIds(...args),
    confirmAnnotationRead: (...args) =>
      parts.optimisticNotes.confirmAnnotationRead(...args),
    confirmCachedUserSession: (...args) =>
      parts.currentUserLoad.confirmCachedUserSession(...args),
    createSaveContentBulkImportJobId: (...args) =>
      parts.bulkImport.createSaveContentBulkImportJobId(...args),
    decrementInFlightSourceContentSave: (...args) =>
      parts.noteReferences.decrementInFlightSourceContentSave(...args),
    ensureCreditsOrPromptUpgrade: (...args) =>
      parts.entitlements.ensureCreditsOrPromptUpgrade(...args),
    ensureSaveContentBulkImportPolling: (...args) =>
      parts.bulkImport.ensureSaveContentBulkImportPolling(...args),
    ensureValidContext: (...args) =>
      parts.tabGuards.ensureValidContext(...args),
    executeSaveNoteToPageRequest: (...args) =>
      parts.noteSaveRequest.executeSaveNoteToPageRequest(...args),
    forgetAnnotationAwaitingReadConfirmation: (...args) =>
      parts.optimisticNotes.forgetAnnotationAwaitingReadConfirmation(...args),
    getActiveEditor: (...args) => parts.editors.getActiveEditor(...args),
    getAnnotationIdsAwaitingReadConfirmation: (...args) =>
      parts.optimisticNotes.getAnnotationIdsAwaitingReadConfirmation(...args),
    getContentProcessingSubscription: (...args) =>
      parts.contentProcessing.getContentProcessingSubscription(...args),
    getCurrentEntitlements: (...args) =>
      parts.entitlements.getCurrentEntitlements(...args),
    getDashboardUrlImportController: (...args) =>
      parts.urlImports.getDashboardUrlImportController(...args),
    getExternalCurrentPage: (...args) =>
      parts.hostUpdates.getExternalCurrentPage(...args),
    getRootReferencesFromContentReferences: (...args) =>
      parts.notesLoad.getRootReferencesFromContentReferences(...args),
    getSavedEntityForUnsavedReference: (...args) =>
      parts.noteReferences.getSavedEntityForUnsavedReference(...args),
    getUnsavedAnnotationSaveEntries: (...args) =>
      parts.unsavedNotes.getUnsavedAnnotationSaveEntries(...args),
    hasUnsavedAnnotationSaveEntry: (...args) =>
      parts.unsavedNotes.hasUnsavedAnnotationSaveEntry(...args),
    keepDraftOfSlowSave: (...args) =>
      parts.unsavedNotes.keepDraftOfSlowSave(...args),
    holdTab: () => parts.tabGuards.holdTab(),
    hasInFlightSourceContentSave: (...args) =>
      parts.noteReferences.hasInFlightSourceContentSave(...args),
    hideFullScreenOverlay: (...args) =>
      parts.overlays.hideFullScreenOverlay(...args),
    hideUpgradeStatusOverlay: (...args) =>
      parts.overlays.hideUpgradeStatusOverlay(...args),
    hideSaveNotification: (...args) =>
      parts.saveNotification.hideSaveNotification(...args),
    incrementInFlightSourceContentSave: (...args) =>
      parts.noteReferences.incrementInFlightSourceContentSave(...args),
    isAskAiDebugEnabled: (...args) =>
      parts.preferences.isAskAiDebugEnabled(...args),
    isDeferredBootBundleReleased: (...args) =>
      parts.boot.isDeferredBootBundleReleased(...args),
    loadCurrentUserState: (...args) =>
      parts.currentUserLoad.loadCurrentUserState(...args),
    loadCurrentUserStateFromBootBundle: (...args) =>
      parts.currentUserLoad.loadCurrentUserStateFromBootBundle(...args),
    loadLibraryResourcesIntoGlobalCache: (...args) =>
      parts.boot.loadLibraryResourcesIntoGlobalCache(...args),
    loadNotesForContentId: (...args) =>
      parts.notesLoad.loadNotesForContentId(...args),
    loadUnsavedAnnotationSavesFromLocalStorage: (...args) =>
      parts.annotationSaveQueue.loadUnsavedAnnotationSavesFromLocalStorage(
        ...args,
      ),
    loadPersistedUIState: (...args) =>
      parts.preferences.loadPersistedUIState(...args),
    markDeferredLibraryResourcesPending: (...args) =>
      parts.boot.markDeferredLibraryResourcesPending(...args),
    markOptimisticNotePersisted: (...args) =>
      parts.optimisticNotes.markOptimisticNotePersisted(...args),
    mergeContentReferencesIntoCache: (...args) =>
      parts.contentCache.mergeContentReferencesIntoCache(...args),
    mergeUserDocIntoPublicProfile: (...args) =>
      parts.publicProfiles.mergeUserDocIntoPublicProfile(...args),
    persistSaveContentBulkImportProgressCache: (...args) =>
      parts.bulkImportCache.persistSaveContentBulkImportProgressCache(...args),
    refreshContentProcessingStatus: (...args) =>
      parts.contentProcessing.refreshContentProcessingStatus(...args),
    refreshGlobalState: (...args) =>
      parts.globalLoad.refreshGlobalState(...args),
    releaseDeferredBootBundle: (...args) =>
      parts.boot.releaseDeferredBootBundle(...args),
    remindWhenCreditsRunLow: (...args) =>
      parts.saveNotification.remindWhenCreditsRunLow(...args),
    removeUnsavedAnnotationSaveEntries: (...args) =>
      parts.unsavedNotes.removeUnsavedAnnotationSaveEntries(...args),
    replaceLibraryResourceLoadState: (...args) =>
      parts.boot.replaceLibraryResourceLoadState(...args),
    reportContentChangesError: (...args) =>
      parts.contentChanges.reportContentChangesError(...args),
    requestUpgradeFlow: (...args) =>
      parts.entitlements.requestUpgradeFlow(...args),
    resolveNextEntitlementsForUser: (...args) =>
      parts.entitlements.resolveNextEntitlementsForUser(...args),
    resolveOnboardingSubstepIdsForNoteSave: (...args) =>
      parts.annotationSaveQueue.resolveOnboardingSubstepIdsForNoteSave(...args),
    resyncContentEntities: (...args) =>
      parts.contentRefresh.resyncContentEntities(...args),
    rollbackOptimisticNoteCache: (...args) =>
      parts.optimisticNotes.rollbackOptimisticNoteCache(...args),
    savePage: (...args) => parts.pageSave.savePage(...args),
    setCurrentUserPublicProfileHydratedUserId: (...args) =>
      parts.publicProfiles.setCurrentUserPublicProfileHydratedUserId(...args),
    setEntitySaving: (...args) => parts.pageSave.setEntitySaving(...args),
    setSaveContentBulkImportPollState: (...args) =>
      parts.bulkImport.setSaveContentBulkImportPollState(...args),
    setUserState: (...args) => parts.userState.setUserState(...args),
    setupBackgroundListeners: (...args) =>
      parts.backgroundListeners.setupBackgroundListeners(...args),
    setupEscapeListener: (...args) =>
      parts.overlays.setupEscapeListener(...args),
    setupMobileDashboardBackListener: (...args) =>
      parts.overlays.setupMobileDashboardBackListener(...args),
    setupMobileShellThemeListener: (...args) =>
      parts.preferences.setupMobileShellThemeListener(...args),
    setupResizeListener: (...args) =>
      parts.preferences.setupResizeListener(...args),
    setupSystemThemeListener: (...args) =>
      parts.preferences.setupSystemThemeListener(...args),
    setupVisibilityListener: (...args) =>
      parts.backgroundListeners.setupVisibilityListener(...args),
    shouldDeferInitialBootBundle: (...args) =>
      parts.boot.shouldDeferInitialBootBundle(...args),
    showFullScreenOverlay: (...args) =>
      parts.overlays.showFullScreenOverlay(...args),
    showOutOfCreditsOverlay: (...args) =>
      parts.entitlements.showOutOfCreditsOverlay(...args),
    showReadOnlyDemoAccountOverlay: (...args) =>
      parts.overlays.showReadOnlyDemoAccountOverlay(...args),
    showSaveNotification: (...args) =>
      parts.saveNotification.showSaveNotification(...args),
    showUpgradeErrorOverlay: (...args) =>
      parts.overlays.showUpgradeErrorOverlay(...args),
    showUpgradeStatusOverlay: (...args) =>
      parts.overlays.showUpgradeStatusOverlay(...args),
    showUpgradeSuccessOverlay: (...args) =>
      parts.overlays.showUpgradeSuccessOverlay(...args),
    startCurrentUserBootBundle: (...args) =>
      parts.currentUserLoad.startCurrentUserBootBundle(...args),
    startOptimisticSaveContentBulkImportProgress: (...args) =>
      parts.bulkImport.startOptimisticSaveContentBulkImportProgress(...args),
    startSaveContentBulkImportProgress: (...args) =>
      parts.bulkImport.startSaveContentBulkImportProgress(...args),
    stopSaveContentBulkImportPolling: (...args) =>
      parts.bulkImport.stopSaveContentBulkImportPolling(...args),
    syncContentChangesSubscription: (...args) =>
      parts.contentChanges.syncContentChangesSubscription(...args),
    syncMobileThemeToNative: (...args) =>
      parts.preferences.syncMobileThemeToNative(...args),
    takeLibraryBootBundle: (...args) =>
      parts.currentUserLoad.takeLibraryBootBundle(...args),
    trackContentProcessing: (...args) =>
      parts.contentProcessing.trackContentProcessing(...args),
    trackSavedContentProcessing: (...args) =>
      parts.contentProcessing.trackSavedContentProcessing(...args),
    upsertUnsavedAnnotationSaveEntry: (...args) =>
      parts.unsavedNotes.upsertUnsavedAnnotationSaveEntry(...args),
    withReleasableTab: (...args) => parts.tabGuards.withReleasableTab(...args),
    withTabBlockingEffect: (...args) =>
      parts.tabGuards.withTabBlockingEffect(...args),
  };
  const deps = {
    ...host,
    ...links,
    closedViewUpdates: new ClosedViewUpdates({
      isClosed: () => host.getSignal().aborted,
      getUserId: () => host.getState().user?.id,
    }),
    deletedContent: new DeletedContent(),
  };
  const parts: GlobalUIParts = {
    overlays: new GlobalUIOverlayController(deps),
    saveNotification: new GlobalUISaveNotificationController(deps),
    contentCache: new GlobalUIContentCacheController(deps),
    bulkImport: new GlobalUIBulkImportProgressController(deps),
    bulkImportCache: new GlobalUIBulkImportCacheController(deps),
    contentChanges: new GlobalUIContentChangesController(deps),
    contentProcessing: new GlobalUIContentProcessingController(deps),
    publicProfiles: new GlobalUIPublicProfilesController(deps),
    pageSave: new GlobalUIPageSaveController(deps),
    currentUserLoad: new GlobalUICurrentUserLoadController(deps),
    boot: new GlobalUIBootController(deps),
    entitlements: new GlobalUIEntitlementsController(deps),
    editors: new GlobalUIEditorsController(deps),
    notesLoad: new GlobalUINotesLoadController(deps),
    noteReferences: new GlobalUINoteReferencesController(deps),
    optimisticNotes: new GlobalUIOptimisticNotesController(deps),
    noteSaveRequest: new GlobalUINoteSaveRequestController(deps),
    annotationSaveQueue: new GlobalUIAnnotationSaveQueueController(deps),
    unsavedNotes: new GlobalUIUnsavedNotesController(deps),
    noteActions: new GlobalUINoteActionsController(deps),
    backgroundListeners: new GlobalUIBackgroundListenersController(deps),
    urlImports: new GlobalUIUrlImportsController(deps),
    contentRefresh: new GlobalUIContentRefreshController(deps),
    preferences: new GlobalUIPreferencesController(deps),
    viewer: new GlobalUIViewerController(deps),
    hostUpdates: new GlobalUIHostUpdatesController(deps),
    tabGuards: new GlobalUITabGuardsController(deps),
    imageUpload: new GlobalUIImageUploadController(deps),
    userState: new GlobalUIUserStateController(deps),
    globalLoad: new GlobalUIGlobalLoadController(deps),
  };
  return parts;
}
