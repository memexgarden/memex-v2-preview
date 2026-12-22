import type { PdfSourceStorageReference } from "@app/common/features/page-interactions/cloud-functions/types";
import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import type { Database, Json } from "@app/common/storage/database.types";
export type PdfMetadata = { [key: string]: Json | undefined };
export type PdfLlmUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
};
export type PdfRect = [number, number, number, number];
export type PdfMatrix = [number, number, number, number, number, number];
export type PdfFileMetadata = Partial<
  Record<
    | "Title"
    | "Author"
    | "Subject"
    | "Keywords"
    | "Creator"
    | "Producer"
    | "CreationDate"
    | "ModDate",
    string
  >
>;
export type PdfRasterImage = {
  key: string;
  width: number;
  height: number;
  channels: number;
};
export type PdfPositionCandidates = {
  pageBounds: PdfRect | null;
  imageBlocks: Array<{
    index: number;
    bbox: PdfRect | null;
    transform: PdfMatrix | null;
    image_dimensions: { width: number | null; height: number | null };
  }>;
  vectors: Array<{ bbox: PdfRect; flags: number; color?: number[] }>;
};
export type PdfCoverCrop = {
  x: number;
  y: number;
  width: number;
  height: number;
  points: [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ];
};
export type PdfRenderedCover = {
  png: Uint8Array;
  width: number;
  height: number;
  crop: PdfCoverCrop;
};
export type PdfRenderedPage = {
  png: Uint8Array;
  cover?: PdfRenderedCover;
  positionCandidates?: PdfPositionCandidates;
};
export type PdfExtractedImage = { image: PdfRasterImage; imagePng: Uint8Array };
export type PdfDocumentMetadata = {
  totalPages: number;
  fileMetadata: PdfFileMetadata;
};

export interface PdfRenderedDocument extends PdfDocumentMetadata {
  renderCover(): Promise<PdfRenderedCover>;
  renderPage(
    pageNumber: number,
    includeExtractedImages: boolean,
  ): Promise<PdfRenderedPage>;
  extractPageImages(pageNumber: number): Promise<PdfExtractedImage[]>;
  destroy(): Promise<void>;
}
export interface PdfNativeDocument extends PdfDocumentMetadata {
  renderCover(): PdfRenderedCover;
  renderPage(input: {
    pageNumber: number;
    includeExtractedImages: boolean;
  }): PdfRenderedPage;
  extractPageImages(pageNumber: number): Promise<PdfExtractedImage[]>;
  destroy(): Promise<void>;
}
export interface PdfRenderingSession {
  openDocument(sourceBytes: Uint8Array): Promise<PdfRenderedDocument>;
  destroy(): Promise<void>;
}
export interface PdfDocumentRendererServiceInterface {
  createSession(): PdfRenderingSession;
  openDocument(
    sourceBytes: Uint8Array,
    session?: PdfRenderingSession,
  ): Promise<PdfRenderedDocument>;
}
export type PdfOpenedJobDocument = {
  renderer: PdfRenderedDocument;
  totalPages: number;
  sourceBytes: Uint8Array;
  sourceFingerprint: string;
  pdfMetadataPatch: PdfMetadata;
};
export type PdfRendererOperations = {
  open: {
    payload: { sourceBytes: Uint8Array };
    result: PdfDocumentMetadata & { documentId: number };
  };
  renderCover: { payload: { documentId: number }; result: PdfRenderedCover };
  renderPage: {
    payload: {
      documentId: number;
      pageNumber: number;
      includeExtractedImages: boolean;
    };
    result: PdfRenderedPage;
  };
  extractPageImages: {
    payload: { documentId: number; pageNumber: number };
    result: PdfExtractedImage[];
  };
  closeDocument: { payload: { documentId: number }; result: void };
  close: { payload: undefined; result: void };
};
export type PdfRendererRequest = {
  [Operation in keyof PdfRendererOperations]: {
    id: number;
    operation: Operation;
    payload: PdfRendererOperations[Operation]["payload"];
  };
}[keyof PdfRendererOperations];
export type PdfRendererResponse =
  | { ready: true }
  | {
      id: number;
      result?: PdfRendererOperations[keyof PdfRendererOperations]["result"];
      error?: { name: string; message: string; stack?: string };
    };

export type PdfIngestionJobRow = Pick<
  Database["public"]["Tables"]["pdf_ingestion_jobs"]["Row"],
  | "id"
  | "user_id"
  | "content_entity_id"
  | "status"
  | "model"
  | "transcription_prompt"
  | "source_storage_path"
  | "include_extracted_images"
  | "processed_pages"
  | "total_pages"
  | "usage"
  | "started_at"
  | "options"
>;
export type PdfClaimedPageRow =
  Database["public"]["Functions"]["claim_pdf_ingestion_page_jobs"]["Returns"][number];
export type PdfPageJobRow = PdfClaimedPageRow & { id: string; options?: Json };
export type PdfJobDocumentRow =
  | Pick<
      PdfIngestionJobRow,
      "id" | "user_id" | "source_storage_path" | "options"
    >
  | PdfPageJobRow;
export type PdfStoredContentEntity = Pick<
  Database["public"]["Tables"]["content_entities"]["Row"],
  | "id"
  | "type"
  | "external_id"
  | "user_id"
  | "metadata"
  | "lifecycle_status"
  | "created_at"
  | "updated_at"
>;
export type PdfFailedPageUpdate = {
  page_job_id: string;
  status: string;
  attempts: number;
  last_error: string;
  next_retry_at: string | null;
  finished_at: string | null;
};
export type PdfPageOutcomes = {
  completedPageJobIds: string[];
  failedUpdates: PdfFailedPageUpdate[];
};
export type PdfPageLane = {
  laneIndex: number;
  initialClaimSize: number;
  activeConcurrency: number;
  refillFromDatabase: boolean;
  refillClaimSize: number;
};
export type PdfIngestionStageResult = {
  success: boolean;
  status: string;
  message?: string;
  contentEntityId?: string;
};
export type PdfPageBatchResult = {
  claimedCount: number;
  completedCount: number;
  retriedOrFailedCount: number;
  finalizedCount: number;
};
export type PdfIngestionRunPayload = { jobId?: string };
export type PdfIngestionRunResult =
  | {
      mode: "single";
      jobId: string;
      result: PdfIngestionStageResult;
      pageResult: PdfPageBatchResult;
    }
  | {
      mode: "claim";
      claimed: number;
      results: Array<{ jobId: string; result: PdfIngestionStageResult }>;
      pageResult: PdfPageBatchResult;
    };
export type PdfIngestionRunnerConfig = {
  claimBatchSize: number;
  staleInterval: string;
  pageStaleInterval: string;
  pageJobMaxAttempts: number;
  pageClaimBatchSize: number;
  notifyChannel: string;
  listenEnabled: boolean;
  fallbackSweepMs: number;
};
export interface PdfIngestionRunner {
  start(): Promise<void>;
  stop(): Promise<void>;
  run(payload?: PdfIngestionRunPayload): Promise<PdfIngestionRunResult>;
  initializeSource(
    payload: PdfIngestionInitializeInput,
  ): Promise<PdfIngestionInitializeOutput>;
}

export type PdfIngestionInitializeInput = {
  userId: string;
  sourceUrl?: string;
  sourceStorage?: PdfSourceStorageReference;
  metadata?: Partial<PdfContentEntity>;
  processingRequestId?: string;
  // Largest new PDF the user's credits can pay for. A new PDF with more
  // pages is rejected before any ingestion work starts.
  maxBillablePages?: number;
};

export type PdfInitializedContentEntity = Partial<PdfContentEntity> & {
  id: string;
  contentEntityId: string;
  type: "pdf";
  external_id: string | undefined;
  user_id: string | undefined;
  created_at: number;
  updated_at: number;
  status?: string;
};

export type PdfIngestionInitializeOutput = {
  entity: PdfInitializedContentEntity;
  contentEntityId: string;
  fingerprint: string;
  isNew: boolean;
  jobId?: string;
  sourceStoragePath?: string;
};

export interface PdfIngestionRunnerServiceInterface {
  initializePdfSource(
    input: PdfIngestionInitializeInput,
  ): Promise<PdfIngestionInitializeOutput>;
}

export type PdfAutoTagDispatchInput = {
  contentEntityId: string;
  userId: string;
  processingRequestId?: string;
};

export interface PdfIngestionServiceInterface {
  dispatchIndexContent(contentEntityId: string): Promise<void>;
  dispatchAutoTagContent(input: PdfAutoTagDispatchInput): Promise<void>;
  startNotifications(input: {
    channel: string;
    onNotification(payload: string): void;
    onError(error: Error): void;
    onEnd(): void;
  }): Promise<() => Promise<void>>;
  startInterval(
    callback: () => void,
    intervalMs: number,
  ): ReturnType<typeof setInterval>;
  stopInterval(handle: ReturnType<typeof setInterval>): void;
}
