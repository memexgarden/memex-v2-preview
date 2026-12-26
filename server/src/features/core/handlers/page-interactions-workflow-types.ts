import type { Effect } from "effect";
import type {
  ContentBillingWorkflow as ContentBillingMethods,
  ContentBillingOperations,
} from "../../entitlements/types";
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
import type {
  SaveContentBatchLogicInterface,
  SaveContentWorkflowPorts,
  AnnotationSaveLogicInterface,
  FetchPublicWebPageContentOperation,
  UrlSaveLogicInterface,
  SavedContentMediaLogicInterface,
  SaveContentOperations,
  UrlSaveOperations,
  SaveEnrichmentLogicInterface,
  ReferencedContentSaveLogicInterface,
  PdfSaveLogicInterface,
  SaveTagsLogicInterface,
  MemexV1WebHtmlFallbackLogicInterface,
  GetPdfViewerSourceLogicInterface,
  PatchContentEntityMetadataLogicInterface,
  PreparePdfSourceUploadLogicInterface,
  SaveContentByUrlLogicInterface,
  SaveUserLibraryEntryLogicInterface,
  SetAnnotationPrivateLogicInterface,
  DeleteContentEntityLogicInterface,
  FetchPdfProxyLogicInterface,
  GetContentEntitiesLogicInterface,
  GetContentReferencesLogicInterface,
  GetPdfSearchSnippetsLogicInterface,
} from "../../page-interactions/logic/types";
import type { SaveContentReceiptOutput } from "@app/common/features/page-interactions/handlers/types";
import type { TranscriptSegment } from "@app/common/features/transcript-display/types";
import type {
  JevEvaluationLogicDeps,
  JevEvaluationLogicInterface,
} from "../../typesafe/types";
import type {
  MediaCandidateOperations,
  MediaCandidateTranscriptionParams,
  MediaCandidateTranscriptionResult,
} from "../../content-enrichment/types";
import type { SearchIndexingOperations } from "../../search/types";
import type { AgentTagOperations } from "../../agent-actions/types";

type SaveBillingWorkflow = {
  assertCanStartSaveStep: ContentBillingMethods["assertCanStartSaveStep"];
  chargeUsageBalance: ContentBillingMethods["chargeUsageBalance"];
  getBaseSaveUsageListPriceMicros: ContentBillingOperations["getBaseSaveUsageListPriceMicros"];
  getMaxBillablePdfPages: ContentBillingMethods["getMaxBillablePdfPages"];
  resolveLibrarySaveChargeMicros: ContentBillingMethods["resolveLibrarySaveChargeMicros"];
};

type SaveBatchLogic = SaveContentBatchLogicInterface;
type SaveContentPorts = SaveContentWorkflowPorts;

type AnnotationSave =
  AnnotationSaveLogicInterface["saveAnnotationContentEntity"];
type UrlSave = UrlSaveLogicInterface["saveContentUrl"];

type SavedTranscripts = Record<string, TranscriptSegment[]>;
export type TranscribeSavedContentMedia = (
  input: Omit<
    MediaCandidateTranscriptionParams<SavedTranscripts>,
    "deps" | "transcriptionWorkflow"
  >,
) => Effect.Effect<
  MediaCandidateTranscriptionResult<SavedTranscripts>,
  unknown
>;

type PersistSavedContentMedia =
  SavedContentMediaLogicInterface["transcribeAndPersistContentMedia"];

export type PageInteractionsRuntimeWorkflow = {
  contentProcessing: ContentProcessingWorkflow;
  createJevEvaluator: (
    deps: JevEvaluationLogicDeps,
  ) => Pick<JevEvaluationLogicInterface, "evaluate" | "forBillingContext">;
  saveBilling: SaveBillingWorkflow;
  saveContentEntity: SaveContentOperations["saveContentEntity"];
  saveContentEntityFunction: SaveContentOperations["saveContentEntityFunction"];
  transcribeMediaUrlCandidatesWithBilling: MediaCandidateOperations["transcribeMediaUrlCandidatesWithBilling"];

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
      save: UrlSaveOperations["save"];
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
  }) => Effect.Effect<void, unknown>;
  saveContentEntityBatch: (
    payload: Parameters<SaveBatchLogic["saveContentEntityBatch"]>[0],
    deps: FunctionHandlerDeps,
    save: SaveContentPorts["saveContentEntity"],
  ) => ReturnType<SaveBatchLogic["saveContentEntityBatch"]>;
  saveContentEntityReceipt: (
    payload: Parameters<SaveBatchLogic["saveContentEntityReceipt"]>[0],
    deps: FunctionHandlerDeps,
    save: SaveContentPorts["saveContentEntityWithProcessingRequest"],
  ) => Promise<SaveContentReceiptOutput>;
  scheduleDirectIndexContentInvocation: (
    params: Omit<
      Parameters<
        SaveEnrichmentLogicInterface["scheduleDirectIndexContentInvocation"]
      >[0],
      "runtime"
    > & { deps: FunctionHandlerDeps },
  ) => void;
  scheduleEnrichContentInvocation: (
    params: Omit<
      Parameters<
        SaveEnrichmentLogicInterface["scheduleEnrichContentInvocation"]
      >[0],
      "runtime"
    > & { deps: FunctionHandlerDeps },
  ) => void;
  fetchPublicWebPageContent: FetchPublicWebPageContentOperation;
  resolveUnsavedReferencesForSave: ReferencedContentSaveLogicInterface["resolveUnsavedReferencesForSave"];
  saveQuotedLinkedInPostViaSaveFlow: ReferencedContentSaveLogicInterface["saveQuotedLinkedInPostViaSaveFlow"];
  saveQuotedTweetViaSaveFlow: ReferencedContentSaveLogicInterface["saveQuotedTweetViaSaveFlow"];
  normalizePdfViewerSelectorExternalIdForSave: PdfSaveLogicInterface["normalizeSelectorExternalId"];
  uploadInlinePdfSourceForInitialization: PdfSaveLogicInterface["uploadInlineSource"];
  resolveRequestedSaveTags: SaveTagsLogicInterface["resolveRequestedSaveTags"];
  readMemexV1HtmlFallback: MemexV1WebHtmlFallbackLogicInterface["readForFailedFetch"];
  preparation: SaveContentPreparation;
  sharing: SaveContentSharing;
  pageRetrieval: PageContentRetrieval;
  urlSave: UrlSavePreparation;
  failureInbox: AsyncFailureInbox;
  enrichment: SaveContentEnrichment;
  mediaTranscriptionQueue: MediaTranscriptionQueue;
  getPdfViewerSource: GetPdfViewerSourceLogicInterface["execute"];
  patchContentEntityMetadata: PatchContentEntityMetadataLogicInterface["execute"];
  preparePdfSourceUpload: PreparePdfSourceUploadLogicInterface["execute"];
  saveContentByUrl: SaveContentByUrlLogicInterface["execute"];
  saveUserLibraryEntry: SaveUserLibraryEntryLogicInterface["execute"];
  setAnnotationPrivate: SetAnnotationPrivateLogicInterface["execute"];
  buildCanonicalChunkReferenceEntity: SearchIndexingOperations["buildCanonicalChunkReferenceEntity"];
  buildRequiredSocialIdentitySearchChunks: SearchIndexingOperations["buildRequiredSocialIdentitySearchChunks"];
  deleteSearchContentPoints: SearchContentIndexingOperation<"deleteSearchContentPoints">;
  hasRequiredSocialIdentitySearchChunks: SearchIndexingOperations["hasRequiredSocialIdentitySearchChunks"];
  indexContent: SearchIndexingOperations["indexContent"];
  listAvailableTags: AgentTagOperations["listAvailableTags"];
  saveContentBatch: SaveContentOperations["saveContentBatch"];
  materializeCanonicalChunks: SearchIndexingOperations["materializeCanonicalChunks"];
  syncSearchContentUserIds: SearchContentIndexingOperation<"syncSearchContentUserIds">;
  signedStorageUrlConfig: {
    instanceOrigin: string | null;
    configuredPublicUrl: string | null;
  };
  deleteContentEntity: DeleteContentEntityLogicInterface["execute"];
  fetchPdfProxy: FetchPdfProxyLogicInterface["execute"];
  getContentEntities: GetContentEntitiesLogicInterface["execute"];
  getReferencesForContentId: GetContentReferencesLogicInterface["getReferences"];
  getReferencedContentForContentId: GetContentReferencesLogicInterface["getReferencedContent"];
  getPdfSearchSnippets: GetPdfSearchSnippetsLogicInterface["execute"];
};
