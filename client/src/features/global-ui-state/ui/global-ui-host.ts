import type { Effect } from "effect";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { TaskName } from "@app/common/features/core/logic/logic";
import type { ClosedViewUpdates } from "@/features/core/utils/closed-view-updates";
import type { DeletedContent } from "../utils/deleted-content";
import type { ExtGlobalUIState } from "../types";
import type { BaseGlobalUILogic } from "./base-global-ui-logic";
import type {
  ExtUIDependencies,
  ExtUIPlugins,
  ExtUIProps,
} from "./global-ui-logic-types";
import type { FullScreenOverlayStore } from "./full-screen-overlay/full-screen-overlay-store";
import type { GlobalUIOverlayController } from "./global-ui-overlay-controller";
import type { GlobalUISaveNotificationController } from "./global-ui-save-notification-controller";
import type { GlobalUIContentCacheController } from "./global-ui-content-cache-controller";
import type { GlobalUIBulkImportProgressController } from "./global-ui-bulk-import-progress-controller";
import type { GlobalUIBulkImportCacheController } from "./global-ui-bulk-import-cache-controller";
import type { GlobalUIContentChangesController } from "./global-ui-content-changes-controller";
import type { GlobalUIContentProcessingController } from "./global-ui-content-processing-controller";
import type { GlobalUIPublicProfilesController } from "./global-ui-public-profiles-controller";
import type { GlobalUIPageSaveController } from "./global-ui-page-save-controller";
import type { GlobalUICurrentUserLoadController } from "./global-ui-current-user-load-controller";
import type { GlobalUIBootController } from "./global-ui-boot-controller";
import type { GlobalUIEntitlementsController } from "./global-ui-entitlements-controller";
import type { GlobalUIEditorsController } from "./global-ui-editors-controller";
import type { GlobalUINotesLoadController } from "./global-ui-notes-load-controller";
import type { GlobalUINoteReferencesController } from "./global-ui-note-references-controller";
import type { GlobalUIOptimisticNotesController } from "./global-ui-optimistic-notes-controller";
import type { GlobalUINoteSaveRequestController } from "./global-ui-note-save-request-controller";
import type { GlobalUIAnnotationSaveQueueController } from "./global-ui-annotation-save-queue-controller";
import type { GlobalUIUnsavedNotesController } from "./global-ui-unsaved-notes-controller";
import type { GlobalUIBackgroundListenersController } from "./global-ui-background-listeners-controller";
import type { GlobalUIUrlImportsController } from "./global-ui-url-imports-controller";
import type { GlobalUIContentRefreshController } from "./global-ui-content-refresh-controller";
import type { GlobalUIPreferencesController } from "./global-ui-preferences-controller";
import type { GlobalUIHostUpdatesController } from "./global-ui-host-updates-controller";
import type { GlobalUITabGuardsController } from "./global-ui-tab-guards-controller";
import type { GlobalUIUserStateController } from "./global-ui-user-state-controller";
import type { GlobalUIGlobalLoadController } from "./global-ui-global-load-controller";

/** Gives the parts the exact signature of each Logic method they call. */
type HostLogic = BaseGlobalUILogic<ExtUIDependencies, ExtGlobalUIState>;

/**
 * What BaseGlobalUILogic gives to the parts that it delegates to. The Logic
 * keeps the one state: a part reads it through the Logic and changes it with
 * `setSharedState`.
 */
export type GlobalUIHost = {
  services: ExtUIDependencies["services"];
  bgModules: ExtUIDependencies["bgModules"];
  plugins: ExtUIPlugins;
  events: {
    emitDetached(event: ExtUIEvent): void;
    listen(listener: (event: ExtUIEvent) => void): () => void;
  };
  fullScreenOverlayStore: FullScreenOverlayStore;
  getState: () => ExtGlobalUIState;
  getSignal: () => AbortSignal;
  setSharedState: (updates: Partial<ExtGlobalUIState>) => void;
  emitSharedEvent: (event: ExtUIEvent) => void;
  reportContentProcessingError: HostLogic["reportContentProcessingError"];
  executeTask: (
    name: TaskName<ExtGlobalUIState>,
    task: () => Promise<void> | Effect.Effect<void, unknown>,
  ) => Promise<void>;
  shouldSubscribeToContentChanges: HostLogic["shouldSubscribeToContentChanges"];
  saveCurrentPage: HostLogic["saveCurrentPage"];
  getInputs: () => ExtUIProps;
  getPageNoteLoad: HostLogic["getPageNoteLoad"];
  buildSourceContentUnsavedReferenceForNoteSave: HostLogic["buildSourceContentUnsavedReferenceForNoteSave"];
  clearSourceContentUnsavedReferenceForNoteSave: HostLogic["clearSourceContentUnsavedReferenceForNoteSave"];
  generateContentId: HostLogic["generateContentId"];
  getThemeApplicationTarget: HostLogic["getThemeApplicationTarget"];
  restartRpcServer: HostLogic["restartRpcServer"];
};

/** What one part calls on another part. createGlobalUIParts links them. */
export type GlobalUILinks = {
  addAnnotationAwaitingReadConfirmation: GlobalUIOptimisticNotesController["addAnnotationAwaitingReadConfirmation"];
  addContentEntitiesToCache: GlobalUIContentCacheController["addContentEntitiesToCache"];
  applyContentEntityChanges: GlobalUIContentRefreshController["applyContentEntityChanges"];
  applyCurrentUserPublicProfile: GlobalUIPublicProfilesController["applyCurrentUserPublicProfile"];
  applyOptimisticNoteToCache: GlobalUIOptimisticNotesController["applyOptimisticNoteToCache"];
  applyQueuedAnnotationSaveOptimisticState: GlobalUIOptimisticNotesController["applyQueuedAnnotationSaveOptimisticState"];
  applySaveContentBulkImportProgressItems: GlobalUIBulkImportProgressController["applySaveContentBulkImportProgressItems"];
  applySavedUnsavedReferenceEntities: GlobalUINoteReferencesController["applySavedUnsavedReferenceEntities"];
  bootstrapCurrentUserState: GlobalUIBootController["bootstrapCurrentUserState"];
  buildOptimisticNoteEntity: GlobalUIOptimisticNotesController["buildOptimisticNoteEntity"];
  buildReferencedContentUnsavedReferences: GlobalUINoteReferencesController["buildReferencedContentUnsavedReferences"];
  buildSelectorUnsavedReferences: GlobalUINoteReferencesController["buildSelectorUnsavedReferences"];
  cachePublicUserProfiles: GlobalUIPublicProfilesController["cachePublicUserProfiles"];
  checkExtensionValidity: GlobalUITabGuardsController["checkExtensionValidity"];
  confirmReadAnnotations: GlobalUIContentCacheController["confirmReadAnnotations"];
  collectReferencedSelectorsFromReferenceIds: GlobalUINoteReferencesController["collectReferencedSelectorsFromReferenceIds"];
  confirmAnnotationRead: GlobalUIOptimisticNotesController["confirmAnnotationRead"];
  confirmCachedUserSession: GlobalUICurrentUserLoadController["confirmCachedUserSession"];
  createSaveContentBulkImportJobId: GlobalUIBulkImportProgressController["createSaveContentBulkImportJobId"];
  decrementInFlightSourceContentSave: GlobalUINoteReferencesController["decrementInFlightSourceContentSave"];
  ensureCreditsOrPromptUpgrade: GlobalUIEntitlementsController["ensureCreditsOrPromptUpgrade"];
  ensureSaveContentBulkImportPolling: GlobalUIBulkImportProgressController["ensureSaveContentBulkImportPolling"];
  ensureValidContext: GlobalUITabGuardsController["ensureValidContext"];
  executeSaveNoteToPageRequest: GlobalUINoteSaveRequestController["executeSaveNoteToPageRequest"];
  forgetAnnotationAwaitingReadConfirmation: GlobalUIOptimisticNotesController["forgetAnnotationAwaitingReadConfirmation"];
  getActiveEditor: GlobalUIEditorsController["getActiveEditor"];
  getAnnotationIdsAwaitingReadConfirmation: GlobalUIOptimisticNotesController["getAnnotationIdsAwaitingReadConfirmation"];
  getContentProcessingSubscription: GlobalUIContentProcessingController["getContentProcessingSubscription"];
  getCurrentEntitlements: GlobalUIEntitlementsController["getCurrentEntitlements"];
  getDashboardUrlImportController: GlobalUIUrlImportsController["getDashboardUrlImportController"];
  getExternalCurrentPage: GlobalUIHostUpdatesController["getExternalCurrentPage"];
  getRootReferencesFromContentReferences: GlobalUINotesLoadController["getRootReferencesFromContentReferences"];
  getSavedEntityForUnsavedReference: GlobalUINoteReferencesController["getSavedEntityForUnsavedReference"];
  hasInFlightSourceContentSave: GlobalUINoteReferencesController["hasInFlightSourceContentSave"];
  hideFullScreenOverlay: GlobalUIOverlayController["hideFullScreenOverlay"];
  hideUpgradeStatusOverlay: GlobalUIOverlayController["hideUpgradeStatusOverlay"];
  hideSaveNotification: GlobalUISaveNotificationController["hideSaveNotification"];
  holdTab: GlobalUITabGuardsController["holdTab"];
  getUnsavedAnnotationSaveEntries: GlobalUIUnsavedNotesController["getUnsavedAnnotationSaveEntries"];
  hasUnsavedAnnotationSaveEntry: GlobalUIUnsavedNotesController["hasUnsavedAnnotationSaveEntry"];
  keepDraftOfSlowSave: GlobalUIUnsavedNotesController["keepDraftOfSlowSave"];
  incrementInFlightSourceContentSave: GlobalUINoteReferencesController["incrementInFlightSourceContentSave"];
  isAskAiDebugEnabled: GlobalUIPreferencesController["isAskAiDebugEnabled"];
  isDeferredBootBundleReleased: GlobalUIBootController["isDeferredBootBundleReleased"];
  loadCurrentUserState: GlobalUICurrentUserLoadController["loadCurrentUserState"];
  loadCurrentUserStateFromBootBundle: GlobalUICurrentUserLoadController["loadCurrentUserStateFromBootBundle"];
  loadLibraryResourcesIntoGlobalCache: GlobalUIBootController["loadLibraryResourcesIntoGlobalCache"];
  loadNotesForContentId: GlobalUINotesLoadController["loadNotesForContentId"];
  loadUnsavedAnnotationSavesFromLocalStorage: GlobalUIAnnotationSaveQueueController["loadUnsavedAnnotationSavesFromLocalStorage"];
  loadPersistedUIState: GlobalUIPreferencesController["loadPersistedUIState"];
  markDeferredLibraryResourcesPending: GlobalUIBootController["markDeferredLibraryResourcesPending"];
  markOptimisticNotePersisted: GlobalUIOptimisticNotesController["markOptimisticNotePersisted"];
  mergeContentReferencesIntoCache: GlobalUIContentCacheController["mergeContentReferencesIntoCache"];
  mergeUserDocIntoPublicProfile: GlobalUIPublicProfilesController["mergeUserDocIntoPublicProfile"];
  persistSaveContentBulkImportProgressCache: GlobalUIBulkImportCacheController["persistSaveContentBulkImportProgressCache"];
  refreshContentProcessingStatus: GlobalUIContentProcessingController["refreshContentProcessingStatus"];
  refreshGlobalState: GlobalUIGlobalLoadController["refreshGlobalState"];
  releaseDeferredBootBundle: GlobalUIBootController["releaseDeferredBootBundle"];
  remindWhenCreditsRunLow: GlobalUISaveNotificationController["remindWhenCreditsRunLow"];
  removeUnsavedAnnotationSaveEntries: GlobalUIUnsavedNotesController["removeUnsavedAnnotationSaveEntries"];
  replaceLibraryResourceLoadState: GlobalUIBootController["replaceLibraryResourceLoadState"];
  reportContentChangesError: GlobalUIContentChangesController["reportContentChangesError"];
  requestUpgradeFlow: GlobalUIEntitlementsController["requestUpgradeFlow"];
  resolveNextEntitlementsForUser: GlobalUIEntitlementsController["resolveNextEntitlementsForUser"];
  resolveOnboardingSubstepIdsForNoteSave: GlobalUIAnnotationSaveQueueController["resolveOnboardingSubstepIdsForNoteSave"];
  resyncContentEntities: GlobalUIContentRefreshController["resyncContentEntities"];
  rollbackOptimisticNoteCache: GlobalUIOptimisticNotesController["rollbackOptimisticNoteCache"];
  savePage: GlobalUIPageSaveController["savePage"];
  setCurrentUserPublicProfileHydratedUserId: GlobalUIPublicProfilesController["setCurrentUserPublicProfileHydratedUserId"];
  setEntitySaving: GlobalUIPageSaveController["setEntitySaving"];
  setSaveContentBulkImportPollState: GlobalUIBulkImportProgressController["setSaveContentBulkImportPollState"];
  setUserState: GlobalUIUserStateController["setUserState"];
  setupBackgroundListeners: GlobalUIBackgroundListenersController["setupBackgroundListeners"];
  setupEscapeListener: GlobalUIOverlayController["setupEscapeListener"];
  setupMobileDashboardBackListener: GlobalUIOverlayController["setupMobileDashboardBackListener"];
  setupMobileShellThemeListener: GlobalUIPreferencesController["setupMobileShellThemeListener"];
  setupResizeListener: GlobalUIPreferencesController["setupResizeListener"];
  setupSystemThemeListener: GlobalUIPreferencesController["setupSystemThemeListener"];
  setupVisibilityListener: GlobalUIBackgroundListenersController["setupVisibilityListener"];
  shouldDeferInitialBootBundle: GlobalUIBootController["shouldDeferInitialBootBundle"];
  showFullScreenOverlay: GlobalUIOverlayController["showFullScreenOverlay"];
  showOutOfCreditsOverlay: GlobalUIEntitlementsController["showOutOfCreditsOverlay"];
  showReadOnlyDemoAccountOverlay: GlobalUIOverlayController["showReadOnlyDemoAccountOverlay"];
  showSaveNotification: GlobalUISaveNotificationController["showSaveNotification"];
  showUpgradeErrorOverlay: GlobalUIOverlayController["showUpgradeErrorOverlay"];
  showUpgradeStatusOverlay: GlobalUIOverlayController["showUpgradeStatusOverlay"];
  showUpgradeSuccessOverlay: GlobalUIOverlayController["showUpgradeSuccessOverlay"];
  startCurrentUserBootBundle: GlobalUICurrentUserLoadController["startCurrentUserBootBundle"];
  startOptimisticSaveContentBulkImportProgress: GlobalUIBulkImportProgressController["startOptimisticSaveContentBulkImportProgress"];
  startSaveContentBulkImportProgress: GlobalUIBulkImportProgressController["startSaveContentBulkImportProgress"];
  stopSaveContentBulkImportPolling: GlobalUIBulkImportProgressController["stopSaveContentBulkImportPolling"];
  syncContentChangesSubscription: GlobalUIContentChangesController["syncContentChangesSubscription"];
  syncMobileThemeToNative: GlobalUIPreferencesController["syncMobileThemeToNative"];
  takeLibraryBootBundle: GlobalUICurrentUserLoadController["takeLibraryBootBundle"];
  trackContentProcessing: GlobalUIContentProcessingController["trackContentProcessing"];
  trackSavedContentProcessing: GlobalUIContentProcessingController["trackSavedContentProcessing"];
  upsertUnsavedAnnotationSaveEntry: GlobalUIUnsavedNotesController["upsertUnsavedAnnotationSaveEntry"];
  withReleasableTab: GlobalUITabGuardsController["withReleasableTab"];
  withTabBlockingEffect: GlobalUITabGuardsController["withTabBlockingEffect"];
};

/** Each part names the fields that it uses with a Pick of this type. */
export type GlobalUIPartDeps = GlobalUIHost &
  GlobalUILinks & {
    /** For the result of a write that can end while the Logic is closed. */
    closedViewUpdates: ClosedViewUpdates;
    deletedContent: DeletedContent;
  };
