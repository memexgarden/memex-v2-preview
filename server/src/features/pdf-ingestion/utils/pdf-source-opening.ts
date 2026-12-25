import type { PdfSourceStorageReference } from "@app/common/features/page-interactions/handlers/types";
import type { PdfRenderingSession, PdfOpenedJobDocument } from "../types";
import { normalizeError } from "./pdf-ingestion-errors";
import type { PdfLoadedSource } from "./pdf-ingestion-helpers";
import type {
  PdfIngestionOperationContext,
  PdfInitializeSourceOptions,
  PdfOpenJobOptions,
} from "./pdf-ingestion-logic-types";
import { resolveInitializeSourceUrl } from "./pdf-initialize-mapping";
import { getPdfIngestionJobSourceUrl } from "./pdf-job-options";
import { extractPdfFileMetadataPatch } from "./pdf-metadata-normalization";
import { hasPdfMagicBytes, hashPdfBytes } from "./pdf-source-identity";
import {
  downloadPdfSourceStorageBytes,
  uploadPdfSourceBytes,
} from "./pdf-source-objects";
import { LEGACY_PDF_SOURCE_STORAGE_BUCKET } from "./pdf-storage-locations";

const DEFAULT_FETCH_TIMEOUT_MS = 30_000;
const PDF_SOURCE_MAX_BYTES = 150 * 1024 * 1024;

type PdfSourceOpeningDeps = Pick<
  PdfIngestionOperationContext,
  | "storage"
  | "logger"
  | "pdfDocumentRenderer"
  | "safeOutboundRequests"
  | "sourceFetchTimeoutMs"
  | "sourceStorageBucket"
>;

async function fetchPdfSourceBytes(
  deps: PdfSourceOpeningDeps,
  { sourceUrl, signal }: { sourceUrl: string; signal?: AbortSignal },
) {
  const response = await deps.safeOutboundRequests.fetchBytes(sourceUrl, {
    allowedProtocols: ["http:", "https:"],
    maxResponseBytes: PDF_SOURCE_MAX_BYTES,
    timeoutMs: deps.sourceFetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
    signal,
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`PDF source fetch failed with status ${response.status}`);
  }

  const sourceBytes = response.bytes;
  if (sourceBytes.byteLength === 0) {
    throw new Error("PDF source fetch returned an empty body");
  }

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const looksLikePdf =
    contentType.split(";")[0]?.trim() === "application/pdf" ||
    hasPdfMagicBytes(sourceBytes) ||
    sourceUrl.toLowerCase().split("?")[0]?.endsWith(".pdf") === true;
  if (!looksLikePdf) {
    throw new Error("PDF source fetch did not return a PDF response");
  }
  return sourceBytes;
}

/**
 * An earlier run of the same save can have moved the upload to its final path
 * before it stopped. The source of the job of that run is the same file.
 */
async function loadStoredPdfSource(
  deps: PdfSourceOpeningDeps,
  {
    payload,
    sourceStorage,
  }: {
    payload: PdfInitializeSourceOptions["payload"];
    sourceStorage: PdfSourceStorageReference;
  },
): Promise<PdfLoadedSource> {
  const { bucket } = sourceStorage;
  const storagePath = sourceStorage.storagePath.trim();
  try {
    return {
      sourceKind: "storage",
      sourceStorage,
      sourceBytes: await downloadPdfSourceStorageBytes(deps, {
        bucket,
        storagePath,
      }),
    };
  } catch (error) {
    const processingRequestId = payload.processingRequestId?.trim();
    const jobSourcePath = processingRequestId
      ? await deps.storage.findSourcePathOfRequest({
          userId: payload.userId.trim(),
          processingRequestId,
        })
      : null;
    if (!jobSourcePath || jobSourcePath === storagePath) throw error;
    return {
      sourceKind: "storage",
      sourceStorage: { ...sourceStorage, storagePath: jobSourcePath },
      belongsToJob: true,
      sourceBytes: await downloadPdfSourceStorageBytes(deps, {
        bucket,
        storagePath: jobSourcePath,
      }),
    };
  }
}

export async function loadInitializePdfSourceBytes(
  deps: PdfSourceOpeningDeps,
  {
    payload,
    signal,
  }: {
    payload: PdfInitializeSourceOptions["payload"];
    signal?: AbortSignal;
  },
): Promise<PdfLoadedSource> {
  const sourceStorage = payload?.sourceStorage;
  if (
    sourceStorage &&
    typeof sourceStorage.storagePath === "string" &&
    sourceStorage.storagePath.trim().length > 0
  ) {
    return loadStoredPdfSource(deps, { payload, sourceStorage });
  }

  const sourceUrl = resolveInitializeSourceUrl(payload);
  if (!sourceUrl) {
    throw new Error(
      "PDF initialization requires a storage source or HTTP(S) URL",
    );
  }

  return {
    sourceKind: "url",
    sourceUrl,
    sourceBytes: await fetchPdfSourceBytes(deps, { sourceUrl, signal }),
  };
}

export async function openPdfSourceDocumentBytes(
  deps: PdfSourceOpeningDeps,
  {
    sourceBytes,
    rendererSession,
  }: {
    sourceBytes: Uint8Array;
    rendererSession?: PdfRenderingSession;
  },
): Promise<PdfOpenedJobDocument> {
  const sourceFingerprint = hashPdfBytes(sourceBytes);
  const renderer = await deps.pdfDocumentRenderer.openDocument(
    sourceBytes,
    rendererSession,
  );
  return {
    renderer,
    totalPages: renderer.totalPages,
    sourceBytes,
    sourceFingerprint,
    pdfMetadataPatch: extractPdfFileMetadataPatch({
      fileMetadata: renderer.fileMetadata,
      totalPages: renderer.totalPages,
    }),
  };
}

export async function openPdfIngestionJobDocument(
  deps: PdfSourceOpeningDeps,
  { jobRow, rendererSession, signal }: PdfOpenJobOptions,
): Promise<PdfOpenedJobDocument> {
  const storage = deps.storage;
  let sourcePdfBytes = null;
  let sourceDownloadError = null;
  const sourceBucket = deps.sourceStorageBucket;
  ({ data: sourcePdfBytes, error: sourceDownloadError } =
    await storage.downloadObject({
      bucket: sourceBucket,
      path: jobRow.source_storage_path,
    }));
  if (
    sourceDownloadError &&
    sourceBucket !== LEGACY_PDF_SOURCE_STORAGE_BUCKET
  ) {
    deps.logger.warn(
      "[pdf-ingestion-runner] Source download failed; trying legacy bucket",
      {
        sourceBucket,
        legacyBucket: LEGACY_PDF_SOURCE_STORAGE_BUCKET,
        storagePath: jobRow.source_storage_path,
      },
    );
    ({ data: sourcePdfBytes, error: sourceDownloadError } =
      await storage.downloadObject({
        bucket: LEGACY_PDF_SOURCE_STORAGE_BUCKET,
        path: jobRow.source_storage_path,
      }));
  }

  let sourceBytes = null;
  if (sourceDownloadError) {
    const sourceUrl = getPdfIngestionJobSourceUrl(jobRow);
    if (!sourceUrl) {
      throw normalizeError(
        sourceDownloadError,
        "Failed to download source PDF",
      );
    }

    deps.logger.info(
      "[pdf-ingestion-runner] Fetching source PDF from queued source URL",
      { jobId: jobRow.id },
    );
    const userId =
      "ingestion_job_id" in jobRow
        ? (await storage.getIngestionJob(jobRow.ingestion_job_id))?.user_id
        : jobRow.user_id;
    if (!userId) throw new Error("Missing PDF ingestion owner");
    sourceBytes = await fetchPdfSourceBytes(deps, { sourceUrl, signal });
    await uploadPdfSourceBytes(deps, {
      userId,
      sourceStoragePath: jobRow.source_storage_path,
      bytes: sourceBytes,
    });
  } else {
    if (!sourcePdfBytes)
      throw new Error("Source PDF download returned no data");
    sourceBytes = new Uint8Array(await sourcePdfBytes.arrayBuffer());
  }

  return openPdfSourceDocumentBytes(deps, {
    sourceBytes,
    rendererSession,
  });
}
