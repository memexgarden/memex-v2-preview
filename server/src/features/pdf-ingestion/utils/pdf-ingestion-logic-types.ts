import type {
  SaveContentInput,
  SaveContentOutput,
} from "@app/common/features/page-interactions/cloud-functions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { BackendLogicProps } from "../../core/logic/types";
import type { SafeOutboundRequestServiceInterface } from "../../core/services/safe-outbound-request-service";
import type { OpenRouterServiceInterface } from "~/features/open-router/types";
import type {
  PdfIngestionInitializeInput,
  PdfIngestionInitializeOutput,
} from "../services/pdf-ingestion-runner-service";
import type { PdfIngestionServiceInterface } from "../services/pdf-ingestion-service";
import type { PdfIngestionStorageInterface } from "../storage/pdf-ingestion-storage";
import type {
  PdfLlmUsage,
  PdfRenderedCover,
  PdfRenderedDocument,
  PdfRenderingSession,
  PdfDocumentRendererServiceInterface,
  PdfOpenedJobDocument,
  PdfClaimedPageRow,
  PdfJobDocumentRow,
  PdfPageOutcomes,
  PdfPageLane,
  PdfIngestionStageResult,
} from "../types";
import type { PdfSavedCover } from "./pdf-ingestion-helpers";

type PdfOpenRouterChat = Pick<OpenRouterServiceInterface, "chat">;
type PdfSaveContentEntity = (
  payload: SaveContentInput,
  deps: FunctionHandlerDeps,
) => Promise<SaveContentOutput>;
export type PdfIndexContentDispatch = (input: {
  contentEntityId: string;
}) => Promise<void>;
export type PdfAutoTagContentDispatch = (input: {
  contentEntityId: string;
  userId: string;
  processingRequestId?: string;
}) => Promise<void>;

export type PdfIngestionLogicDeps = BackendLogicProps<
  never,
  "logger" | "openRouter"
> & {
  storage: { pdfIngestion: PdfIngestionStorageInterface };
  services: {
    pdfIngestion: PdfIngestionServiceInterface;
    pdfDocumentRenderer: PdfDocumentRendererServiceInterface;
    safeOutboundRequests: Pick<
      SafeOutboundRequestServiceInterface,
      "fetchBytes"
    >;
  };
  sourceFetchTimeoutMs?: number;
  saveContentEntityDeps: FunctionHandlerDeps;
  saveContentEntityFn: PdfSaveContentEntity;
  sourceStorageBucket?: string;
  openRouterHeaders?: Record<string, string>;
};
type PdfStageDependencies = {
  triggerIndexContent?: PdfIndexContentDispatch;
  triggerAutoTagContent?: PdfAutoTagContentDispatch;
};
export type PdfUploadCoverOptions = PdfStageDependencies & {
  contentEntityId: string;
  renderedCover: PdfRenderedCover;
  patchMetadata?: boolean;
};
export type PdfSaveCoverOptions = PdfStageDependencies & {
  contentEntityId: string;
  renderCoverImage: () => PdfRenderedCover | Promise<PdfRenderedCover>;
  patchMetadata?: boolean;
};
export type PdfSaveRenderedCoverOptions = PdfUploadCoverOptions & {
  jobId?: string;
  uploadCoverImage?: (input: PdfUploadCoverOptions) => Promise<PdfSavedCover>;
};
export type PdfSinglePageOptions = PdfStageDependencies & {
  renderer: PdfRenderedDocument;
  model: string;
  basePrompt: string;
  reasoning?: boolean;
  includeExtractedImages: boolean;
  contentEntityId: string;
  pageNumber: number;
  jobId?: string;
  saveRenderedCoverImageBestEffort?: (
    input: PdfSaveRenderedCoverOptions,
  ) => Promise<PdfSavedCover | null>;
};
export type PdfOpenJobOptions = PdfStageDependencies & {
  jobRow: PdfJobDocumentRow;
  rendererSession?: PdfRenderingSession;
};
export type PdfInitializeJobOptions = PdfStageDependencies & {
  jobId: string;
  pageJobMaxAttempts: number;
  openJobDocument?: (input: PdfOpenJobOptions) => Promise<PdfOpenedJobDocument>;
  ownsJobDocument?: boolean;
  finalizeJob?: (
    input: PdfFinalizeJobOptions,
  ) => Promise<PdfIngestionStageResult>;
};
export type PdfPageBatchOptions = PdfStageDependencies & {
  pageStaleInterval: string;
  pageJobMaxAttempts: number;
  pageClaimBatchSize: number;
  ingestionJobId?: string | null;
  processSinglePage?: (input: PdfSinglePageOptions) => Promise<PdfLlmUsage>;
  openJobDocument?: (input: PdfOpenJobOptions) => Promise<PdfOpenedJobDocument>;
  finalizeJob?: (
    input: PdfFinalizeJobOptions,
  ) => Promise<PdfIngestionStageResult>;
};
export type PdfFinalizeJobOptions = PdfStageDependencies & {
  jobId: string;
  usageDelta?: PdfLlmUsage;
};
export type PdfLaneOptions = {
  lane: PdfPageLane;
  claimPageJobs(input: {
    lane: PdfPageLane;
    limit: number;
  }): Promise<PdfClaimedPageRow[]>;
  processPageJob(row: PdfClaimedPageRow): Promise<PdfLlmUsage>;
  applyPageOutcomes(input: PdfPageOutcomes): Promise<void>;
  pageJobMaxAttempts: number;
};
export type PdfInitializeSourceOptions = PdfStageDependencies & {
  payload: PdfIngestionInitializeInput;
  pageJobMaxAttempts?: number;
};
export type PdfInitializeSourceResult = PdfIngestionInitializeOutput;

/**
 * What the PDF ingestion Logic gives to its operations. Each operation module
 * picks only the members that it uses.
 */
export type PdfIngestionOperationContext = Omit<
  PdfIngestionLogicDeps["services"],
  "openRouter"
> &
  Pick<
    PdfIngestionLogicDeps,
    | "openRouterHeaders"
    | "sourceFetchTimeoutMs"
    | "saveContentEntityDeps"
    | "saveContentEntityFn"
  > & {
    storage: PdfIngestionStorageInterface;
    openRouter: PdfOpenRouterChat;
    sourceStorageBucket: string;
  };
