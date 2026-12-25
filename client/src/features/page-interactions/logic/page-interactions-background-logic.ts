import { Effect, Semaphore } from "effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { getPersonalPageStatusEffect } from "../utils/get-personal-page-status";
import type {
  SaveContentForCurrentAccount,
  PageInteractionsBackgroundRemoteInterface,
  PageInteractionsBackgroundState,
  PageInteractionsEvent,
  SavedContentEntityWithJob,
} from "./types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type {
  SaveContentReceiptInput,
  SaveContentReceiptOutput,
} from "@app/common/features/page-interactions/handlers/types";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import { SaveOutboxRetryPlugin } from "./save-outbox-retry-plugin";
import { ContentChangesSubscriptionsPlugin } from "./content-changes-subscriptions-plugin";
import { registerCommandBridgeListener } from "../utils/command-bridge-listener";
import type { PageInteractionsBackgroundDeps } from "../utils/operation-context";
import { registerTabUrlListeners } from "../utils/tab-url-notification";
import {
  createAutoTaggingRule,
  deleteAutoTaggingRule,
  enqueueAutoTaggingBackfill,
  getAutoTaggingBackfillEstimate,
  getAutoTaggingRules,
  getAutoTaggingRulesForTagIds,
  listAutoTaggingBackfillQueue,
  updateAutoTaggingRule,
} from "../utils/auto-tagging-rules";
import { bindOperation } from "../utils/bind-operation";
import {
  getContentEntities,
  getContentInfoByExternalId,
  getCurrentUserContentIdForLibraryEntryId,
  getCurrentUserLibraryEntryIdForContentId,
  getGlobalSelectorsForExternalId,
  getHtmlFromContentEntity,
  getPageTags,
  getSelectorsByEntityIds,
  getTagsForContentIds,
  updateSelector,
} from "../utils/content-entity-queries";
import {
  addNoteToContent,
  deleteAnnotation,
  deletePage,
  deleteSelector,
  indexAnnotation,
  patchContentEntityMetadata,
  saveContentEntityToUserLibrary,
  setAnnotationPrivate,
  updateAnnotation,
} from "../utils/content-mutations";
import {
  getActiveContentProcessingJobIdForContentEntity,
  getContentProcessingJobStatus,
  getContentProcessingTranscriptionProgress,
  getSaveContentBulkImportProgress,
  subscribeToContentProcessingRealtime,
  unsubscribeFromContentProcessingRealtime,
} from "../utils/content-processing-operations";
import {
  createReferenceBetweenContentEntities,
  getAnnotationRepliesForContentId,
  getChatThreadsForContentId,
  getReferencedContentForContentId,
  getReferencesForContentId,
  getUserProfilesByIds,
} from "../utils/content-references";
import { createPageFromData } from "../utils/create-page-from-data";
import {
  deleteFailedUrlInboxEntry,
  deleteFailedUrlInboxEntryByNormalizedUrl,
  discardQueuedPageSaves,
  listFailedUrlInboxEntries,
  upsertFailedUrlInboxEntry,
} from "../utils/failed-url-inbox";
import { saveCurrentPage } from "../utils/get-or-create-page";
import { openPageAndScrollToSelector } from "../utils/open-page-and-scroll-to-selector";
import {
  getCurrentWindowTabImportPreview,
  openHelpPage,
  openPageWithSidebar,
  setBadgeText,
} from "../utils/page-actions";
import {
  fetchPdfBytesByUrl,
  getPdfDocumentData,
  getPdfSearchSnippets,
  getPdfViewerSourceUrl,
  uploadPdfSourceForIngestion,
} from "../utils/pdf-operations";
import {
  createAnnotation,
  retryFailedUrlInboxEntry,
  saveAnnotationWithRelationships,
  saveContentEntity,
  saveContentEntityBatch,
  saveCurrentWindowTabs,
  saveSelector,
  saveSelectors,
} from "../utils/save-content-operations";
import {
  saveFacebookReelFromFeed,
  saveTikTokFromFeed,
  saveTweetFromFeed,
  saveYoutubeShortFromFeed,
} from "../utils/save-social-content-from-feed";
import {
  addTagRelationship,
  createNewTag,
  deleteTag,
  generateTagId,
  getAllTagEntities,
  getTagEntities,
  removeTagFromContentEntity,
  renameTag,
  updateTag,
} from "../utils/tag-operations";

export class PageInteractionsBackgroundLogic extends LogicWithRPC<
  PageInteractionsBackgroundDeps,
  PageInteractionsBackgroundState,
  PageInteractionsEvent,
  PageInteractionsBackgroundRemoteInterface,
  {
    contentChanges: ContentChangesSubscriptionsPlugin;
    saveOutbox: SaveOutboxRetryPlugin;
  }
> {
  private readonly tagUsageWrites = Semaphore.makeUnsafe(1);
  private readonly ops = {
    getRunSignal: () => this.signal,
    deps: this.deps,
    events: this.events,
  };
  private readonly tagOps = {
    ...this.ops,
    recordTagUsage: (tagId: string) => this.recordTagUsage(tagId),
  };

  subscribeToContentProcessingRealtime = bindOperation(
    this.ops,
    subscribeToContentProcessingRealtime,
  );
  unsubscribeFromContentProcessingRealtime = bindOperation(
    this.ops,
    unsubscribeFromContentProcessingRealtime,
  );
  getSaveContentBulkImportProgress = bindOperation(
    this.ops,
    getSaveContentBulkImportProgress,
  );
  getContentProcessingTranscriptionProgress = bindOperation(
    this.ops,
    getContentProcessingTranscriptionProgress,
  );
  getActiveContentProcessingJobIdForContentEntity = bindOperation(
    this.ops,
    getActiveContentProcessingJobIdForContentEntity,
  );
  getContentProcessingJobStatus = bindOperation(
    this.ops,
    getContentProcessingJobStatus,
  );
  addNoteToContent = bindOperation(this.ops, addNoteToContent);
  patchContentEntityMetadata = bindOperation(
    this.ops,
    patchContentEntityMetadata,
  );
  updateAnnotation = bindOperation(this.ops, updateAnnotation);
  indexAnnotation = bindOperation(this.ops, indexAnnotation);
  saveContentEntityToUserLibrary = bindOperation(
    this.ops,
    saveContentEntityToUserLibrary,
  );
  deleteAnnotation = bindOperation(this.ops, deleteAnnotation);
  deleteSelector = bindOperation(this.ops, deleteSelector);
  deletePage = bindOperation(this.ops, deletePage);
  setAnnotationPrivate = bindOperation(this.ops, setAnnotationPrivate);
  uploadPdfSourceForIngestion = bindOperation(
    this.ops,
    uploadPdfSourceForIngestion,
  );
  fetchPdfBytesByUrl = bindOperation(this.ops, fetchPdfBytesByUrl);
  getPdfSearchSnippets = bindOperation(this.ops, getPdfSearchSnippets);
  getPdfDocumentData = bindOperation(this.ops, getPdfDocumentData);
  getPdfViewerSourceUrl = bindOperation(this.ops, getPdfViewerSourceUrl);
  saveContentEntityBatch = bindOperation(this.ops, saveContentEntityBatch);
  saveSelector = bindOperation(this.ops, saveSelector);
  saveSelectors = bindOperation(this.ops, saveSelectors);
  saveAnnotationWithRelationships = bindOperation(
    this.ops,
    saveAnnotationWithRelationships,
  );
  retryFailedUrlInboxEntry = bindOperation(this.ops, retryFailedUrlInboxEntry);
  removeTagFromContentEntity = bindOperation(
    this.ops,
    removeTagFromContentEntity,
  );
  createNewTag = bindOperation(this.ops, createNewTag);
  renameTag = bindOperation(this.ops, renameTag);
  deleteTag = bindOperation(this.ops, deleteTag);
  updateTag = bindOperation(this.ops, updateTag);
  getTagEntities = bindOperation(this.ops, getTagEntities);
  generateTagId = bindOperation(this.ops, generateTagId);
  getAllTagEntities = bindOperation(this.ops, getAllTagEntities);
  getAutoTaggingRulesForTagIds = bindOperation(
    this.ops,
    getAutoTaggingRulesForTagIds,
  );
  createAutoTaggingRule = bindOperation(this.ops, createAutoTaggingRule);
  updateAutoTaggingRule = bindOperation(this.ops, updateAutoTaggingRule);
  deleteAutoTaggingRule = bindOperation(this.ops, deleteAutoTaggingRule);
  getAutoTaggingBackfillEstimate = bindOperation(
    this.ops,
    getAutoTaggingBackfillEstimate,
  );
  enqueueAutoTaggingBackfill = bindOperation(
    this.ops,
    enqueueAutoTaggingBackfill,
  );
  getAutoTaggingRules = bindOperation(this.ops, getAutoTaggingRules);
  getReferencesForContentId = bindOperation(
    this.ops,
    getReferencesForContentId,
  );
  getAnnotationRepliesForContentId = bindOperation(
    this.ops,
    getAnnotationRepliesForContentId,
  );
  getReferencedContentForContentId = bindOperation(
    this.ops,
    getReferencedContentForContentId,
  );
  getUserProfilesByIds = bindOperation(this.ops, getUserProfilesByIds);
  createReferenceBetweenContentEntities = bindOperation(
    this.ops,
    createReferenceBetweenContentEntities,
  );
  getChatThreadsForContentId = bindOperation(
    this.ops,
    getChatThreadsForContentId,
  );
  getContentInfoByExternalId = bindOperation(
    this.ops,
    getContentInfoByExternalId,
  );
  getHtmlFromContentEntity = bindOperation(this.ops, getHtmlFromContentEntity);
  getPageTags = bindOperation(this.ops, getPageTags);
  getTagsForContentIds = bindOperation(this.ops, getTagsForContentIds);
  getContentEntities = bindOperation(this.ops, getContentEntities);
  getCurrentUserLibraryEntryIdForContentId = bindOperation(
    this.ops,
    getCurrentUserLibraryEntryIdForContentId,
  );
  getCurrentUserContentIdForLibraryEntryId = bindOperation(
    this.ops,
    getCurrentUserContentIdForLibraryEntryId,
  );
  updateSelector = bindOperation(this.ops, updateSelector);
  getSelectorsByEntityIds = bindOperation(this.ops, getSelectorsByEntityIds);
  getGlobalSelectorsForExternalId = bindOperation(
    this.ops,
    getGlobalSelectorsForExternalId,
  );
  upsertFailedUrlInboxEntry = bindOperation(
    this.ops,
    upsertFailedUrlInboxEntry,
  );
  deleteFailedUrlInboxEntry = bindOperation(
    this.ops,
    deleteFailedUrlInboxEntry,
  );
  deleteFailedUrlInboxEntryByNormalizedUrl = bindOperation(
    this.ops,
    deleteFailedUrlInboxEntryByNormalizedUrl,
  );
  discardQueuedPageSaves = bindOperation(this.ops, discardQueuedPageSaves);
  listFailedUrlInboxEntries = bindOperation(
    this.ops,
    listFailedUrlInboxEntries,
  );
  openPageAndScrollToSelector = bindOperation(
    this.ops,
    openPageAndScrollToSelector,
  );
  createAnnotation = bindOperation(this.ops, createAnnotation);
  saveCurrentWindowTabs = bindOperation(this.ops, saveCurrentWindowTabs);
  saveCurrentPage = bindOperation(this.ops, saveCurrentPage);
  createPageFromData = bindOperation(this.ops, createPageFromData);
  listAutoTaggingBackfillQueue = bindOperation(
    this.ops,
    listAutoTaggingBackfillQueue,
  );
  setBadgeText = bindOperation(this.ops, setBadgeText);
  openHelpPage = bindOperation(this.ops, openHelpPage);
  openPageWithSidebar = bindOperation(this.ops, openPageWithSidebar);
  getPersonalPageStatus(params: { externalId: string; normalizedUrl: string }) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(getPersonalPageStatusEffect(this.deps, params), signal),
    );
  }
  getCurrentWindowTabImportPreview = bindOperation(
    this.ops,
    getCurrentWindowTabImportPreview,
  );
  addTagRelationship = bindOperation(this.tagOps, addTagRelationship);
  saveTweetFromFeed = bindOperation(this.tagOps, saveTweetFromFeed);
  saveTikTokFromFeed = bindOperation(this.tagOps, saveTikTokFromFeed);
  saveYoutubeShortFromFeed = bindOperation(
    this.tagOps,
    saveYoutubeShortFromFeed,
  );
  saveFacebookReelFromFeed = bindOperation(
    this.tagOps,
    saveFacebookReelFromFeed,
  );

  generateContentId = async (): Promise<string> => generateUUID();

  remoteInterface: PageInteractionsBackgroundRemoteInterface = {
    subscribeToContentProcessingRealtime:
      this.subscribeToContentProcessingRealtime,
    unsubscribeFromContentProcessingRealtime:
      this.unsubscribeFromContentProcessingRealtime,
    subscribeToContentChanges: this.subscribeToContentChanges,
    unsubscribeFromContentChanges: this.unsubscribeFromContentChanges,
    getPersonalPageStatus: this.getPersonalPageStatus,
    getContentInfoByExternalId: this.getContentInfoByExternalId,
    saveCurrentPage: this.saveCurrentPage,
    getCurrentWindowTabImportPreview: this.getCurrentWindowTabImportPreview,
    saveCurrentWindowTabs: this.saveCurrentWindowTabs,
    getSaveContentBulkImportProgress: this.getSaveContentBulkImportProgress,
    saveTweetFromFeed: this.saveTweetFromFeed,
    saveTikTokFromFeed: this.saveTikTokFromFeed,
    saveYoutubeShortFromFeed: this.saveYoutubeShortFromFeed,
    saveFacebookReelFromFeed: this.saveFacebookReelFromFeed,
    uploadPdfSourceForIngestion: this.uploadPdfSourceForIngestion,
    patchContentEntityMetadata: this.patchContentEntityMetadata,
    deletePage: this.deletePage,
    setBadgeText: this.setBadgeText,
    getHtmlFromContentEntity: this.getHtmlFromContentEntity,
    createNewTag: this.createNewTag,
    renameTag: this.renameTag,
    deleteTag: this.deleteTag,
    updateTag: this.updateTag,
    getAutoTaggingRules: this.getAutoTaggingRules,
    getAutoTaggingRulesForTagIds: this.getAutoTaggingRulesForTagIds,
    createAutoTaggingRule: this.createAutoTaggingRule,
    updateAutoTaggingRule: this.updateAutoTaggingRule,
    deleteAutoTaggingRule: this.deleteAutoTaggingRule,
    getAutoTaggingBackfillEstimate: this.getAutoTaggingBackfillEstimate,
    enqueueAutoTaggingBackfill: this.enqueueAutoTaggingBackfill,
    listAutoTaggingBackfillQueue: this.listAutoTaggingBackfillQueue,
    addTagRelationship: this.addTagRelationship,
    removeTagFromContentEntity: this.removeTagFromContentEntity,
    saveContentEntityToUserLibrary: this.saveContentEntityToUserLibrary,
    createAnnotation: this.createAnnotation,
    deleteAnnotation: this.deleteAnnotation,
    deleteSelector: this.deleteSelector,
    updateAnnotation: this.updateAnnotation,
    indexAnnotation: this.indexAnnotation,
    getReferencesForContentId: this.getReferencesForContentId,
    getReferencedContentForContentId: this.getReferencedContentForContentId,
    getUserProfilesByIds: this.getUserProfilesByIds,
    createReferenceBetweenContentEntities:
      this.createReferenceBetweenContentEntities,
    getChatThreadsForContentId: this.getChatThreadsForContentId,
    createPageFromData: this.createPageFromData,
    saveContentEntity: this.saveContentEntity,
    saveContentEntityBatch: this.saveContentEntityBatch,
    addNoteToContent: this.addNoteToContent,
    getContentProcessingJobStatus: this.getContentProcessingJobStatus,
    getContentProcessingTranscriptionProgress:
      this.getContentProcessingTranscriptionProgress,
    getActiveContentProcessingJobIdForContentEntity:
      this.getActiveContentProcessingJobIdForContentEntity,
    fetchPdfBytesByUrl: this.fetchPdfBytesByUrl,
    getPdfSearchSnippets: this.getPdfSearchSnippets,
    getPdfDocumentData: this.getPdfDocumentData,
    getPdfViewerSourceUrl: this.getPdfViewerSourceUrl,
    generateContentId: this.generateContentId,
    getTagEntities: this.getTagEntities,
    generateTagId: this.generateTagId,
    getAllTagEntities: this.getAllTagEntities,
    openPageAndScrollToSelector: this.openPageAndScrollToSelector,
    openPageWithSidebar: this.openPageWithSidebar,
    openHelpPage: this.openHelpPage,
    saveSelector: this.saveSelector,
    saveSelectors: this.saveSelectors,
    updateSelector: this.updateSelector,
    getPreferredSummaryChunkContext: this.getPreferredSummaryChunkContext,
    saveAnnotationWithRelationships: this.saveAnnotationWithRelationships,
    setAnnotationPrivate: this.setAnnotationPrivate,
    getAnnotationRepliesForContentId: this.getAnnotationRepliesForContentId,
    getSelectorsByEntityIds: this.getSelectorsByEntityIds,
    getGlobalSelectorsForExternalId: this.getGlobalSelectorsForExternalId,
    getPageTags: this.getPageTags,
    getTagsForContentIds: this.getTagsForContentIds,
    getContentEntities: this.getContentEntities,
    getCurrentUserLibraryEntryIdForContentId:
      this.getCurrentUserLibraryEntryIdForContentId,
    getCurrentUserContentIdForLibraryEntryId:
      this.getCurrentUserContentIdForLibraryEntryId,
    listFailedUrlInboxEntries: this.listFailedUrlInboxEntries,
    upsertFailedUrlInboxEntry: this.upsertFailedUrlInboxEntry,
    deleteFailedUrlInboxEntry: this.deleteFailedUrlInboxEntry,
    deleteFailedUrlInboxEntryByNormalizedUrl:
      this.deleteFailedUrlInboxEntryByNormalizedUrl,
    discardQueuedPageSaves: this.discardQueuedPageSaves,
    retryFailedUrlInboxEntry: this.retryFailedUrlInboxEntry,
    events: this.events,
  };

  constructor(deps: PageInteractionsBackgroundDeps) {
    super({
      deps,
      initialState: {
        lastNotifiedUrls: new Map<number, string>(),
      },
      plugins: {
        contentChanges: (pluginDeps) =>
          new ContentChangesSubscriptionsPlugin(pluginDeps),
        saveOutbox: (pluginDeps) => new SaveOutboxRetryPlugin(pluginDeps),
      },
    });
  }

  async subscribeToContentChanges(params: {
    subscriptionId: string;
  }): Promise<void> {
    return this.plugins.contentChanges.addSubscription({
      subscriptionId: params.subscriptionId,
      tabId: this.rpcContext?.callingTabId ?? null,
      signal: this.signal,
      rpcSignal: this.rpcContext?.signal,
      events: this.events,
    });
  }

  async unsubscribeFromContentChanges(params: {
    subscriptionId: string;
  }): Promise<void> {
    this.plugins.contentChanges.removeSubscription(params.subscriptionId);
  }

  protected async onCleanup(): Promise<void> {
    this.plugins.saveOutbox.stopRetry();
  }

  protected async onInitialize(): Promise<void> {
    registerTabUrlListeners({
      deps: this.deps,
      getLastNotifiedUrls: () => this.state.lastNotifiedUrls,
      setLastNotifiedUrls: (lastNotifiedUrls) =>
        this.setState({ lastNotifiedUrls }),
      removeForTab: (tabId) => this.plugins.contentChanges.removeForTab(tabId),
      registerCleanup: (cleanup) => this.registerCleanup(cleanup),
    });

    this.registerCleanup(() => this.plugins.contentChanges.clear());

    this.registerCleanup(
      registerCommandBridgeListener({
        deps: this.deps,
        openPageWithSidebar: (params) => this.openPageWithSidebar(params),
        openPageAndScrollToSelector: (params) =>
          this.openPageAndScrollToSelector(params),
      }),
    );

    void this.refreshForCurrentUser();
  }

  async refreshForCurrentUser(): Promise<void> {
    this.plugins.saveOutbox.setupSaveOutboxRetry(this.events);
    await this.replayQueuedSaveRequests();
  }

  replayQueuedSaveRequests = (): Promise<void> =>
    this.plugins.saveOutbox.replayQueuedSaveRequests(this.events);

  async saveContentEntity(
    params: SaveContentReceiptInput,
  ): Promise<SaveContentReceiptOutput>;
  async saveContentEntity(
    params: SaveContentForCurrentAccount,
  ): Promise<SavedContentEntityWithJob>;
  async saveContentEntity(
    entity: ContentEntity,
  ): Promise<SavedContentEntityWithJob>;
  async saveContentEntity(
    input:
      SaveContentReceiptInput | SaveContentForCurrentAccount | ContentEntity,
  ): Promise<SavedContentEntityWithJob | SaveContentReceiptOutput> {
    return saveContentEntity(this.ops, input);
  }

  getPreferredSummaryChunkContext(params: { contentEntityId: string }) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.deps.storage.pageInteractions.getPreferredSummaryChunkContext(
          params,
        ),
        signal,
      ),
    );
  }
  /** The tag is saved already, so a failure is only reported. */
  private recordTagUsage(tagId: string): Effect.Effect<void> {
    const storage = this.deps.recentlyUsedTagsStorage;
    const request = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: (error) => error });
    return this.tagUsageWrites.withPermits(1)(
      Effect.gen(function* () {
        const existing = yield* request(() => storage.getTagIds());
        const updated = [tagId, ...existing.filter((id) => id !== tagId)];
        yield* request(() => storage.setTagIds(updated.slice(0, 50)));
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() =>
            this.deps.services.errorHandling.captureError(error, {
              context: "page-interactions:record-tag-usage",
              errorClass: "yellow",
            }),
          ),
        ),
      ),
    );
  }
}
