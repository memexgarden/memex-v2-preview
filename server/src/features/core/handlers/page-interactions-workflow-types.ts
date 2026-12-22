import type { ContentBillingWorkflow as ContentBillingMethods } from "../../entitlements/types";
import type {
  AsyncFailureInbox,
  MediaTranscriptionQueue,
  PageContentRetrieval,
  SaveContentEnrichment,
  SaveContentPreparation,
  SaveContentSharing,
  UrlSavePreparation,
} from "../../page-interactions/types";
import type { ContentProcessingWorkflow } from "./content-processing-workflow";
import type { SearchContentIndexingOperation } from "./search-workflow-types";
import type { FunctionHandlerDeps } from "./types";

type SaveBillingWorkflow = {
  assertCanStartSaveStep: ContentBillingMethods["assertCanStartSaveStep"];
  chargeUsageBalance: ContentBillingMethods["chargeUsageBalance"];
  getBaseSaveUsageListPriceMicros: typeof import("../../entitlements/utils/content-billing").getBaseSaveUsageListPriceMicros;
  getMaxBillablePdfPages: ContentBillingMethods["getMaxBillablePdfPages"];
  resolveLibrarySaveChargeMicros: ContentBillingMethods["resolveLibrarySaveChargeMicros"];
};

type SaveBatchLogic =
  import("../../page-interactions/logic/save-content-batch-logic").SaveContentBatchLogic;
type SaveContentPorts =
  import("../../page-interactions/utils/save-content-workflow-ports").SaveContentWorkflowPorts;

type AnnotationSave =
  import("../../page-interactions/logic/annotation-save-logic").AnnotationSaveLogic["saveAnnotationContentEntity"];
type UrlSave =
  import("../../page-interactions/logic/url-save-logic").UrlSaveLogic["saveContentUrl"];

type TranscriptionCandidates =
  typeof import("../../content-enrichment/utils/transcribe-media-url-candidates-with-billing").transcribeMediaUrlCandidatesWithBilling<
    Record<
      string,
      import("@app/common/features/transcript-display/types").TranscriptSegment[]
    >
  >;
export type TranscribeSavedContentMedia = (
  input: Omit<
    Parameters<TranscriptionCandidates>[0],
    "deps" | "transcriptionWorkflow"
  >,
) => ReturnType<TranscriptionCandidates>;

type PersistSavedContentMedia =
  import("../../page-interactions/logic/saved-content-media-logic").SavedContentMediaLogic["transcribeAndPersistContentMedia"];

export type PageInteractionsRuntimeWorkflow = {
  contentProcessing: ContentProcessingWorkflow;
  createJevEvaluator: (
    deps: ConstructorParameters<
      typeof import("../../typesafe/logic/jev-evaluation-logic").JevEvaluationLogic
    >[0],
  ) => Pick<
    import("../../typesafe/logic/jev-evaluation-logic").JevEvaluationLogic,
    "evaluate" | "forBillingContext"
  >;
  saveBilling: SaveBillingWorkflow;
  saveContentEntity: typeof import("../../page-interactions/logic/save-content-entity-logic").saveContentEntity;
  saveContentEntityFunction: typeof import("../../page-interactions/logic/save-content-entity-logic").saveContentEntityFunction;
  transcribeMediaUrlCandidatesWithBilling: typeof import("../../content-enrichment/utils/transcribe-media-url-candidates-with-billing").transcribeMediaUrlCandidatesWithBilling;

  transcribeAndPersistContentMedia: (
    params: Omit<
      Parameters<PersistSavedContentMedia>[0],
      "userId" | "transcribe"
    > & { deps: FunctionHandlerDeps },
  ) => ReturnType<PersistSavedContentMedia>;
  saveAnnotationContentEntity: (
    params: Omit<Parameters<AnnotationSave>[0], "userId" | "operations"> & {
      deps: FunctionHandlerDeps;
    },
  ) => ReturnType<AnnotationSave>;
  saveContentUrl: (
    params: Omit<Parameters<UrlSave>[0], "userId" | "operations"> & {
      deps: FunctionHandlerDeps;
      save: import("../../page-interactions/logic/url-save-logic").UrlSaveOperations["save"];
      fetchPublicUrlContent: SaveContentPorts["fetchPublicUrlContent"];
    },
  ) => ReturnType<UrlSave>;
  processQueuedSaveContentBulkImportItem: (
    params: Omit<
      Parameters<SaveBatchLogic["processQueuedSaveContentBulkImportItem"]>[0],
      "failStage" | "saveContentEntityWithProcessingRequest"
    > & {
      deps: FunctionHandlerDeps;
      saveContentEntityWithProcessingRequest: SaveContentPorts["saveContentEntityWithProcessingRequest"];
    },
  ) => ReturnType<SaveBatchLogic["processQueuedSaveContentBulkImportItem"]>;
  refreshSaveContentBulkImportParent: (params: {
    deps: FunctionHandlerDeps;
    parentRequestId: string;
  }) => Promise<void>;
  saveContentEntityBatch: (
    payload: Parameters<SaveBatchLogic["saveContentEntityBatch"]>[0],
    deps: FunctionHandlerDeps,
    save: SaveContentPorts["saveContentEntity"],
  ) => ReturnType<SaveBatchLogic["saveContentEntityBatch"]>;
  saveContentEntityReceipt: (
    payload: Parameters<SaveBatchLogic["saveContentEntityReceipt"]>[0],
    deps: FunctionHandlerDeps,
    save: SaveContentPorts["saveContentEntityWithProcessingRequest"],
  ) => ReturnType<SaveBatchLogic["saveContentEntityReceipt"]>;
  scheduleDirectIndexContentInvocation: (
    params: Omit<
      Parameters<
        import("../../page-interactions/logic/save-enrichment-logic").SaveEnrichmentLogic["scheduleDirectIndexContentInvocation"]
      >[0],
      "runtime"
    > & { deps: FunctionHandlerDeps },
  ) => void;
  scheduleEnrichContentInvocation: (
    params: Omit<
      Parameters<
        import("../../page-interactions/logic/save-enrichment-logic").SaveEnrichmentLogic["scheduleEnrichContentInvocation"]
      >[0],
      "runtime"
    > & { deps: FunctionHandlerDeps },
  ) => void;
  resolveUnsavedReferencesForSave: import("../../page-interactions/logic/referenced-content-save-logic").ReferencedContentSaveLogic["resolveUnsavedReferencesForSave"];
  saveQuotedLinkedInPostViaSaveFlow: import("../../page-interactions/logic/referenced-content-save-logic").ReferencedContentSaveLogic["saveQuotedLinkedInPostViaSaveFlow"];
  saveQuotedTweetViaSaveFlow: import("../../page-interactions/logic/referenced-content-save-logic").ReferencedContentSaveLogic["saveQuotedTweetViaSaveFlow"];
  normalizePdfViewerSelectorExternalIdForSave: import("../../page-interactions/logic/pdf-save-logic").PdfSaveLogic["normalizeSelectorExternalId"];
  uploadInlinePdfSourceForInitialization: import("../../page-interactions/logic/pdf-save-logic").PdfSaveLogic["uploadInlineSource"];
  resolveRequestedSaveTags: import("../../page-interactions/logic/save-tags-logic").SaveTagsLogic["resolveRequestedSaveTags"];
  readMemexV1HtmlFallback: import("../../page-interactions/logic/memex-v1-web-html-fallback-logic").MemexV1WebHtmlFallbackLogic["readForFailedFetch"];
  preparation: SaveContentPreparation;
  sharing: SaveContentSharing;
  pageRetrieval: PageContentRetrieval;
  urlSave: UrlSavePreparation;
  failureInbox: AsyncFailureInbox;
  enrichment: SaveContentEnrichment;
  mediaTranscriptionQueue: MediaTranscriptionQueue;
  getPdfViewerSource: import("../../page-interactions/logic/get-pdf-viewer-source-logic").GetPdfViewerSourceLogic["execute"];
  patchContentEntityMetadata: import("../../page-interactions/logic/patch-content-entity-metadata-logic").PatchContentEntityMetadataLogic["execute"];
  preparePdfSourceUpload: import("../../page-interactions/logic/prepare-pdf-source-upload-logic").PreparePdfSourceUploadLogic["execute"];
  saveContentByUrl: import("../../page-interactions/logic/save-content-by-url-logic").SaveContentByUrlLogic["execute"];
  saveUserLibraryEntry: import("../../page-interactions/logic/save-user-library-entry-logic").SaveUserLibraryEntryLogic["execute"];
  setAnnotationPrivate: import("../../page-interactions/logic/set-annotation-private-logic").SetAnnotationPrivateLogic["execute"];
  buildCanonicalChunkReferenceEntity: typeof import("../../search/indexing/shared/selector-chunks").buildCanonicalChunkReferenceEntity;
  buildRequiredSocialIdentitySearchChunks: typeof import("../../search/indexing/shared/social-identity-chunk-completeness").buildRequiredSocialIdentitySearchChunks;
  deleteSearchContentPoints: SearchContentIndexingOperation<"deleteSearchContentPoints">;
  hasRequiredSocialIdentitySearchChunks: typeof import("../../search/indexing/shared/social-identity-chunk-completeness").hasRequiredSocialIdentitySearchChunks;
  indexContent: typeof import("../../search/handlers/index-content").indexContent;
  listAvailableTags: typeof import("../../agent-actions/utils/tags").listAvailableTags;
  saveContentBatch: typeof import("../../page-interactions/logic/save-content-entity-logic").saveContentBatch;
  materializeCanonicalChunks: typeof import("../../search/indexing/shared/canonical-chunks").materializeCanonicalChunks;
  syncSearchContentUserIds: SearchContentIndexingOperation<"syncSearchContentUserIds">;
  signedStorageUrlConfig: {
    instanceOrigin: string | null;
    configuredPublicUrl: string | null;
  };
  deleteContentEntity: import("../../page-interactions/logic/delete-content-entity-logic").DeleteContentEntityLogic["execute"];
  fetchPdfProxy: import("../../page-interactions/logic/fetch-pdf-proxy-logic").FetchPdfProxyLogic["execute"];
  getContentEntities: import("../../page-interactions/logic/get-content-entities-logic").GetContentEntitiesLogic["execute"];
  getReferencesForContentId: import("../../page-interactions/logic/get-content-references-logic").GetContentReferencesLogic["getReferences"];
  getReferencedContentForContentId: import("../../page-interactions/logic/get-content-references-logic").GetContentReferencesLogic["getReferencedContent"];
  getPdfSearchSnippets: import("../../page-interactions/logic/get-pdf-search-snippets-logic").GetPdfSearchSnippetsLogic["execute"];
};
