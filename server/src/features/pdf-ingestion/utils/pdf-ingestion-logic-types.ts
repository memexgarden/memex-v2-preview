import type {
  SaveContentInput,
  SaveContentOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type { OpenRouterServiceInterface } from "~/features/open-router/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { BackendLogicProps } from "../../core/logic/types";
import type { SafeOutboundRequestServiceInterface } from "../../core/services/types";
import type {
  PdfIngestionInitializeInput,
  PdfIngestionInitializeOutput,
} from "../types";
import type { PdfIngestionServiceInterface } from "../types";
import type { PdfIngestionStorageInterface } from "../storage/pdf-ingestion-storage";
import type {
  PdfRenderedCover,
  PdfRenderedDocument,
  PdfRenderingSession,
  PdfDocumentRendererServiceInterface,
  PdfOpenedJobDocument,
  PdfJobDocumentRow,
} from "../types";
import type { PdfSavedCover } from "./pdf-ingestion-helpers";

type PdfOpenRouterChat = Pick<OpenRouterServiceInterface, "chat">;
type PdfSaveContentEntity = (
  payload: SaveContentInput,
  deps: FunctionHandlerDeps,
) => Promise<SaveContentOutput>;
export type PdfIngestionLogicDeps = BackendLogicProps<
  never,
  "logger" | "openRouter" | "workOwnership"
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
export type PdfUploadCoverOptions = {
  contentEntityId: string;
  renderedCover: PdfRenderedCover;
  patchMetadata?: boolean;
};
export type PdfSaveCoverOptions = {
  contentEntityId: string;
  renderCoverImage: () => PdfRenderedCover | Promise<PdfRenderedCover>;
  patchMetadata?: boolean;
};
export type PdfSaveRenderedCoverOptions = PdfUploadCoverOptions & {
  jobId?: string;
  uploadCoverImage?: (input: PdfUploadCoverOptions) => Promise<PdfSavedCover>;
};
export type PdfSinglePageOptions = {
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
export type PdfOpenJobOptions = {
  jobRow: PdfJobDocumentRow;
  rendererSession?: PdfRenderingSession;
  signal?: AbortSignal;
};
export type PdfInitializeJobOptions = {
  jobId: string;
  pageJobMaxAttempts: number;
  /** Stays open: the caller owns it. Without it the job's source is opened. */
  openedDocument?: PdfOpenedJobDocument;
};
export type PdfInitializeSourceOptions = {
  payload: PdfIngestionInitializeInput;
  /** Starts the page work of a job without waiting for it. */
  startIngestion: (jobId: string) => void;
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
