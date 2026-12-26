import type { ContentEntity, ContentReferences, TagEntity } from "../types";
import type { PublicSharedAccessInput } from "../../sharing/types";

export interface SaveContentUnsavedReference {
  clientReferenceId: string;
  /** Request-scoped marker used by agent candidate selection only. */
  isCurrentPage?: boolean;
  entity?: Partial<ContentEntity> &
    Pick<ContentEntity, "type"> & { unsaved?: boolean };
  skipFetchHydration?: boolean;
  relationship_type?: "reference" | "reply" | "chunks" | "selector";
  pdfSource?: {
    pdfBase64: string;
    sourceFileName?: string;
  };
  pdfSourceStorage?: PdfSourceStorageReference;
}

/**
 * The server can need minutes for a new page or the transcript of a video
 * range. One request does not live that long, so such a save gets a receipt.
 */
export function hasSlowReference(
  references: SaveContentUnsavedReference[] | undefined,
): boolean {
  return (references ?? []).some(
    ({ entity }) =>
      entity != null &&
      (entity.type !== "selector" || entity.selector_type === "media_range"),
  );
}

export interface PdfSourceStorageReference {
  bucket?: "pdf-assets";
  storagePath: string;
  sourceFileName?: string;
  temporaryUploadId?: string;
}

export type GetContentEntitiesInput = PublicSharedAccessInput & {
  contentIds: string[];
  includeHtml?: boolean;
  includeTranscript?: boolean;
  publicNoteId?: string;
  sharedResourceId?: string;
};

export type GetContentEntitiesOutput = ContentEntity[];

export type GetAgentReferenceContextInput = {
  contentIds: string[];
};

type AgentSourceChunk = {
  contentEntityId: string;
  text: string;
  url: string;
  startTime?: number;
  endTime?: number;
};

export type AgentSource = {
  contentEntityId: string;
  title: string;
  url: string;
  chunks: AgentSourceChunk[];
};

export type AgentSourceAnnotation = {
  contentEntityId: string;
  sourceContentEntityId: string;
  text: string;
};

/** @deprecated Legacy in-process source packet input. MCP responses use AgentSource. */
export type AgentSourceDocument = {
  id: string;
  title: string;
  content_blocks: Array<{ id: string; text: string }>;
  user_annotations: Array<{ id: string; text: string }>;
};

export type GetAgentReferenceContextOutput = {
  contentEntities: ContentEntity[];
  promptReferences: Array<{
    contentEntityId: string;
    text: string;
  }>;
  sources: AgentSource[];
  annotations: AgentSourceAnnotation[];
};

export type GetContentReferencesInput = PublicSharedAccessInput & {
  contentId: string;
  contentIds?: string[];
  publicNoteId?: string;
  sharedResourceId?: string;
  mode?: "content-notes" | "annotation-relationships";
  includeRelationships?: boolean;
};

export type GetContentReferencesOutput = ContentReferences;

export type SaveContentResponseMode = "content" | "receipt";
export type SaveContentProvider = "rapidapi";

// Official X API post data supplied by backend sync and import jobs, so the
// save does not fetch the same post again. Only honoured on service requests.
export interface PrefetchedXPost {
  data: Record<string, unknown>;
  includes?: {
    users?: Record<string, unknown>[];
    media?: Record<string, unknown>[];
    tweets?: Record<string, unknown>[];
  };
}

export interface PrefetchedXProfile {
  id: string;
  name: string;
  username: string;
  description?: string;
  profileImageUrl?: string;
}

export interface SaveContentInput extends PublicSharedAccessInput {
  data: Partial<ContentEntity>;
  sharedResourceId?: string;
  pdfSource?: {
    pdfBase64: string;
    sourceFileName?: string;
  };
  pdfSourceStorage?: PdfSourceStorageReference;
  skipUserLibrary?: boolean;
  skipBilling?: boolean;
  sourceContentId?: string;
  sourceContentExternalId?: string;
  relatedContentIds?: string[];
  unsavedReferences?: SaveContentUnsavedReference[];
  waitForFetch?: boolean;
  skipFetchHydration?: boolean;
  waitForEnrichment?: boolean;
  waitForRequiredMediaEnrichment?: boolean;
  waitForIndexing?: boolean;
  skipEnrichmentScheduling?: boolean;
  provider?: SaveContentProvider;
  responseMode?: SaveContentResponseMode;
  tag_ids?: TagEntity["id"][];
  prefetchedXPost?: PrefetchedXPost;
  prefetchedXProfile?: PrefetchedXProfile;
}

export interface SaveContentUrlInput extends PublicSharedAccessInput {
  sharedResourceId?: string;
  data: {
    url: string;
    title?: string;
    description?: string;
    image_url?: string;
    html?: string;
    created_at?: number;
    updated_at?: number;
    migration_source?: {
      project_id: string;
      collection: string;
      source_id: string;
      source_created_at?: string;
      source_updated_at?: string;
      source_content_type?: string;
      content_type?: string;
      external_id?: string;
      content_id?: string;
      library_id?: string;
    };
  };
  tags?: string[];
  tag_ids?: TagEntity["id"][];
  includeHtml?: boolean;
  skipBilling?: boolean;
  waitForFetch?: boolean;
  waitForEnrichment?: boolean;
  waitForRequiredMediaEnrichment?: boolean;
  waitForIndexing?: boolean;
  provider?: SaveContentProvider;
  responseMode?: SaveContentResponseMode;
}
export interface SaveContentOutput {
  entity: ContentEntity;
  entities: ContentEntity[];
  isNew: boolean;
  jobId?: string;
}
type SaveContentFetchedImage = {
  bytesBase64: string;
  mimeType: string;
  fileName?: string;
};
export interface SaveContentUrlOutput extends SaveContentOutput {
  tags: TagEntity[];
  fetchedImage?: SaveContentFetchedImage;
}

export type SaveContentItemInput = SaveContentInput | SaveContentUrlInput;
export type SaveContentReceiptInput = SaveContentItemInput & {
  responseMode: "receipt";
};

export interface SaveContentBatchInput {
  items: SaveContentItemInput[];
}
export type SaveContentBatchResult =
  | {
      ok: true;
      entity: ContentEntity;
      isNew: boolean;
    }
  | {
      ok: true;
      queued: true;
      processingRequestId: string;
      parentProcessingRequestId: string;
    }
  | {
      ok: false;
      error: string;
      errorCode?: string;
    };
export interface SaveContentBatchOutput {
  results: SaveContentBatchResult[];
  bulkImport?: {
    parentProcessingRequestId: string;
    processingRequestIds: string[];
  };
}
export interface ProcessQueuedSaveContentBulkImportItemInput {
  action: "processQueuedSaveContentBulkImportItem";
  processingRequestId: string;
  /** An earlier call may have started the item: go on only if it is not in progress. */
  resume?: boolean;
}
export interface ProcessQueuedSaveContentBulkImportItemOutput {
  ok: true;
  started: boolean;
  failed: boolean;
  parentRequestId?: string;
}
export interface RetryFailedSaveContentProcessingRequestInput {
  action: "retryFailedSaveContentProcessingRequest";
  processingRequestId: string;
}
export type SaveContentBulkImportProgressStatus =
  "queued" | "running" | "succeeded" | "failed";
export type SaveContentBulkImportProgressItem = {
  processingRequestId: string;
  status: SaveContentBulkImportProgressStatus;
  url: string;
  contentEntityId?: string;
  error?: string;
  errorCode?: string;
};
export type GetSaveContentBulkImportProgressInput = {
  processingRequestIds: string[];
};
export type GetSaveContentBulkImportProgressOutput = {
  items: SaveContentBulkImportProgressItem[];
};
export interface SaveContentReceiptOutput {
  ok: true;
  processingRequestId: string;
}
export type SaveContentFunctionInput =
  | SaveContentReceiptInput
  | SaveContentItemInput
  | SaveContentBatchInput
  | ProcessQueuedSaveContentBulkImportItemInput
  | RetryFailedSaveContentProcessingRequestInput;
export type SaveContentFunctionOutput<
  Input extends SaveContentFunctionInput = SaveContentFunctionInput,
> = Input extends ProcessQueuedSaveContentBulkImportItemInput
  ? ProcessQueuedSaveContentBulkImportItemOutput
  : Input extends RetryFailedSaveContentProcessingRequestInput
    ? SaveContentOutput
    : Input extends SaveContentBatchInput
      ? SaveContentBatchOutput
      : Input extends { responseMode: "receipt" }
        ? SaveContentReceiptOutput
        : Input extends SaveContentUrlInput
          ? SaveContentUrlOutput
          : SaveContentOutput;

export interface SaveContentByUrlInput {
  url: string;
  tags?: string[];
  title?: string;
  description?: string;
  html?: string;
  includeHtml?: boolean;
}

export interface SaveContentByUrlOutput {
  entity: ContentEntity;
  tags: TagEntity[];
  isNew: boolean;
  jobId?: string;
}

export type AddNoteTextSelectorElement = {
  type: "text_selector";
  text: string;
};

export type AddNoteMediaRangeElement = {
  type: "media_range";
  start_time: number;
  end_time: number;
  text?: string;
};

export type AddNoteParagraphElement = {
  type: "paragraph";
  text: string;
};

export type AddNoteReferenceElement = {
  type: "reference";
  url?: string;
  content_id?: ContentEntity["id"];
};

export type AddNoteElement =
  | AddNoteTextSelectorElement
  | AddNoteMediaRangeElement
  | AddNoteParagraphElement
  | AddNoteReferenceElement;

export interface AddNoteToContentInput {
  url?: string;
  content_id?: ContentEntity["id"];
  note: string | AddNoteElement[];
  waitForEnrichment?: boolean;
  waitForIndexing?: boolean;
}

export type AddNoteToContentOutput = SaveContentOutput;

export interface PreparePdfSourceUploadInput {
  sourceFileName?: string;
}

export interface PreparePdfSourceUploadOutput {
  bucket: "pdf-assets";
  temporaryUploadId: string;
  storagePath: string;
  signedUploadUrl: string;
  signedUploadToken: string;
}

export interface GetPdfSearchSnippetsInput {
  contentIds: string[];
  query?: string;
  limitPerContent?: number;
  snippetLength?: number;
}

export interface GetPdfSearchSnippetsOutput {
  snippetsByContentId: Record<
    string,
    Array<{
      pageNumber: number;
      text: string;
    }>
  >;
}

export interface GetPdfViewerSourceInput extends PublicSharedAccessInput {
  contentId: string;
  sharedResourceId?: string;
}

export interface GetPdfViewerSourceOutput {
  sourceUrl: string | null;
}

export interface GetAvailableTagNamesOutput {
  tagNames: string[];
}

export type DeleteContentEntityInput =
  | {
      kind: "page";
      pageId: string;
    }
  | {
      kind: "annotation";
      annotationId: string;
    }
  | {
      kind: "selector";
      selectorId: string;
    }
  | {
      kind: "chatThread";
      threadId: string;
    };

export interface DeleteContentEntityOutput {
  pageContentId?: string;
  deletedAnnotationContentIds: string[];
  deletedSelectorContentIds: string[];
  deletedPageContentIds: string[];
  deletedChatThreadContentIds?: string[];
}

export interface SaveUserLibraryEntryInput {
  contentEntityId: string;
}

export interface SaveUserLibraryEntryOutput {
  libraryId: string;
  isNew: boolean;
}

export interface SetAnnotationPrivateInput {
  annotationId: string;
  isPrivate: boolean;
}

export interface SetAnnotationPrivateOutput {
  success: true;
}

export interface PatchContentEntityMetadataInput {
  contentEntityId: string;
  patch: Record<string, unknown>;
}

export interface PatchContentEntityMetadataOutput {
  success: true;
}
