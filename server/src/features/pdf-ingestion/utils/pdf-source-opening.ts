import { Effect } from "effect";
import { attempt, attemptSync, attemptWrite } from "../../core/utils/attempt";
import type { SafeOutboundBytesResponse } from "../../core/utils/outbound-request-safety";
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
import {
  getPdfIngestionJobSourceUrl,
  getPdfIngestionJobUpload,
  type PdfJobUpload,
} from "./pdf-job-options";
import { extractPdfFileMetadataPatch } from "./pdf-metadata-normalization";
import { hasPdfMagicBytes, hashPdfBytes } from "./pdf-source-identity";
import {
  canonicalizePdfSourceObjectBestEffort,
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

function fetchPdfSourceBytes(
  deps: PdfSourceOpeningDeps,
  sourceUrl: string,
): Effect.Effect<Uint8Array, unknown> {
  return deps.safeOutboundRequests
    .fetchBytesEffect(sourceUrl, {
      allowedProtocols: ["http:", "https:"],
      maxResponseBytes: PDF_SOURCE_MAX_BYTES,
      timeoutMs: deps.sourceFetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
    })
    .pipe(
      Effect.flatMap((response) =>
        attemptSync(() => readPdfResponse(response, sourceUrl)),
      ),
    );
}

function readPdfResponse(
  response: SafeOutboundBytesResponse,
  sourceUrl: string,
): Uint8Array {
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
function loadStoredPdfSource(
  deps: PdfSourceOpeningDeps,
  {
    payload,
    sourceStorage,
  }: {
    payload: PdfInitializeSourceOptions["payload"];
    sourceStorage: PdfSourceStorageReference;
  },
): Effect.Effect<PdfLoadedSource, unknown> {
  const { bucket } = sourceStorage;
  const storagePath = sourceStorage.storagePath.trim();
  const processingRequestId = payload.processingRequestId?.trim();
  const download = (path: string) =>
    attempt(() =>
      downloadPdfSourceStorageBytes(deps, { bucket, storagePath: path }),
    );
  return download(storagePath).pipe(
    Effect.map((sourceBytes): PdfLoadedSource => ({
      sourceKind: "storage",
      sourceStorage,
      sourceBytes,
    })),
    Effect.catch((error) =>
      Effect.gen(function* () {
        const jobSourcePath = processingRequestId
          ? yield* deps.storage.findSourcePathOfRequest({
              userId: payload.userId.trim(),
              processingRequestId,
            })
          : null;
        if (!jobSourcePath || jobSourcePath === storagePath) {
          return yield* Effect.fail(error);
        }
        return {
          sourceKind: "storage" as const,
          sourceStorage: { ...sourceStorage, storagePath: jobSourcePath },
          belongsToJob: true,
          sourceBytes: yield* download(jobSourcePath),
        };
      }),
    ),
  );
}

/** A stop ends the request for the PDF. */
export function loadInitializePdfSourceBytes(
  deps: PdfSourceOpeningDeps,
  { payload }: { payload: PdfInitializeSourceOptions["payload"] },
): Effect.Effect<PdfLoadedSource, unknown> {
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
    return Effect.fail(
      new Error("PDF initialization requires a storage source or HTTP(S) URL"),
    );
  }

  return fetchPdfSourceBytes(deps, sourceUrl).pipe(
    Effect.map((sourceBytes) => ({
      sourceKind: "url",
      sourceUrl,
      sourceBytes,
    })),
  );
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

/** Without the stored source, the job reads its URL again. */
function restorePdfSource(
  deps: PdfSourceOpeningDeps,
  jobRow: PdfOpenJobOptions["jobRow"],
  downloadError: unknown,
): Effect.Effect<Uint8Array, unknown> {
  return Effect.gen(function* () {
    const sourceUrl = getPdfIngestionJobSourceUrl(jobRow);
    if (!sourceUrl) {
      return yield* Effect.fail(
        normalizeError(downloadError, "Failed to download source PDF"),
      );
    }

    deps.logger.info(
      "[pdf-ingestion-runner] Fetching source PDF from queued source URL",
      { jobId: jobRow.id },
    );
    const bytes = yield* fetchPdfSourceBytes(deps, sourceUrl);
    yield* attemptWrite(() =>
      uploadPdfSourceBytes(deps, {
        userId: jobRow.user_id,
        sourceStoragePath: jobRow.source_storage_path,
        bytes,
      }),
    );
    return bytes;
  });
}

type StoredPdfSource = Awaited<
  ReturnType<PdfSourceOpeningDeps["storage"]["downloadObject"]>
>;

/** An outage of the object store is not an answer about the object. */
const isAbsent = ({ error }: StoredPdfSource) => error?.code === "NoSuchKey";

/**
 * Reads the upload of a job whose save has not moved it yet, and moves it. The
 * save can do the same move at the same time.
 */
function takeUploadOfJob(
  deps: PdfSourceOpeningDeps,
  jobRow: PdfOpenJobOptions["jobRow"],
  { bucket, storagePath }: PdfJobUpload,
): Effect.Effect<StoredPdfSource, unknown> {
  return Effect.gen(function* () {
    const uploaded = yield* attempt(() =>
      deps.storage.downloadObject({ bucket, path: storagePath }),
    );
    const { data } = uploaded;
    if (!data) return uploaded;
    const bytes = new Uint8Array(yield* attempt(() => data.arrayBuffer()));
    yield* attemptWrite(() =>
      canonicalizePdfSourceObjectBestEffort(deps, {
        userId: jobRow.user_id,
        fromPath: storagePath,
        toPath: jobRow.source_storage_path,
        bytes,
        bucket,
        jobId: jobRow.id,
      }),
    );
    return uploaded;
  });
}

export function openPdfIngestionJobDocument(
  deps: PdfSourceOpeningDeps,
  { jobRow, rendererSession }: PdfOpenJobOptions,
): Effect.Effect<PdfOpenedJobDocument, unknown> {
  const sourceBucket = deps.sourceStorageBucket;
  const path = jobRow.source_storage_path;
  const download = (bucket: string) =>
    attempt(() => deps.storage.downloadObject({ bucket, path }));
  return Effect.gen(function* () {
    let stored = yield* download(sourceBucket);
    const upload = getPdfIngestionJobUpload(jobRow);
    if (upload && isAbsent(stored)) {
      stored = yield* takeUploadOfJob(deps, jobRow, upload);
      // The save moved the upload after the first look.
      if (isAbsent(stored)) stored = yield* download(sourceBucket);
    }
    if (stored.error && sourceBucket !== LEGACY_PDF_SOURCE_STORAGE_BUCKET) {
      deps.logger.warn(
        "[pdf-ingestion-runner] Source download failed; trying legacy bucket",
        {
          sourceBucket,
          legacyBucket: LEGACY_PDF_SOURCE_STORAGE_BUCKET,
          storagePath: path,
        },
      );
      stored = yield* download(LEGACY_PDF_SOURCE_STORAGE_BUCKET);
    }

    const { data, error } = stored;
    const sourceBytes = error
      ? yield* restorePdfSource(deps, jobRow, error)
      : yield* attempt(async () => {
          if (!data) throw new Error("Source PDF download returned no data");
          return new Uint8Array(await data.arrayBuffer());
        });
    return yield* attempt(() =>
      openPdfSourceDocumentBytes(deps, { sourceBytes, rendererSession }),
    );
  });
}
