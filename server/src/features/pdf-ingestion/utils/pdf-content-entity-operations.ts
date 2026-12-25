import { Effect } from "effect";
import { normalizeContentEntityOriginDateFields } from "@app/common/features/core/utils/content/content-entity-origin-date";
import {
  attempt,
  attemptWrite,
  DATABASE_RETRY,
} from "../../core/utils/attempt";
import type { PdfMetadata } from "../types";
import { isUniqueConstraintError } from "./pdf-ingestion-errors";
import type {
  PdfIngestionOperationContext,
  PdfInitializeSourceOptions,
} from "./pdf-ingestion-logic-types";
import {
  contentEntityRowToPdfEntity,
  stripContentEntityColumns,
  getSourceUrlsForInitialize,
} from "./pdf-initialize-mapping";
import { pdfMetadataObject } from "./pdf-metadata-normalization";

type PdfContentEntityDeps = Pick<
  PdfIngestionOperationContext,
  "storage" | "logger"
>;

export async function loadContentEntityMetadata(
  deps: PdfContentEntityDeps,
  {
    contentEntityId,
  }: {
    contentEntityId: string;
  },
) {
  return deps.storage.getContentEntityMetadata(contentEntityId);
}

/** Stores the named fields. A try after a lost answer reads the PDF again. */
export function patchContentEntityMetadata(
  deps: PdfContentEntityDeps,
  {
    contentEntityId,
    metadataPatch,
  }: {
    contentEntityId: string;
    metadataPatch: PdfMetadata;
  },
): Effect.Effect<void, unknown> {
  const { status, ...metadataFields } = metadataPatch;
  const lifecycleStatus = typeof status === "string" ? status : undefined;
  const writeKeys = Object.keys(metadataFields);
  if (writeKeys.length === 0 && !lifecycleStatus) return Effect.void;

  return attempt(() =>
    loadContentEntityMetadata(deps, { contentEntityId }),
  ).pipe(
    Effect.flatMap((previousMetadata) =>
      deps.storage.mergeContentEntityMetadata({
        contentEntityId,
        previousMetadata,
        metadata: pdfMetadataObject(
          normalizeContentEntityOriginDateFields({
            ...previousMetadata,
            ...metadataFields,
          }),
        ),
        writeKeys,
        status: lifecycleStatus,
      }),
    ),
    Effect.retry(DATABASE_RETRY),
    Effect.uninterruptible,
  );
}

export function patchPdfFileMetadataBestEffort(
  deps: PdfContentEntityDeps,
  {
    contentEntityId,
    metadataPatch,
    jobId,
  }: {
    contentEntityId: string;
    metadataPatch: PdfMetadata;
    jobId?: string;
  },
): Effect.Effect<void> {
  if (!metadataPatch || typeof metadataPatch !== "object") {
    return Effect.void;
  }

  return patchContentEntityMetadata(deps, {
    contentEntityId,
    metadataPatch,
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        deps.logger.warn(
          "[pdf-ingestion-runner] PDF file metadata patch failed",
          { jobId, contentEntityId, error },
        ),
      ),
    ),
  );
}

export function patchPdfSourceFingerprintBestEffort(
  deps: PdfContentEntityDeps,
  {
    contentEntityId,
    fingerprint,
    jobId,
  }: {
    contentEntityId: string;
    fingerprint: string;
    jobId?: string;
  },
): Effect.Effect<void> {
  if (!fingerprint) return Effect.void;

  return Effect.gen(function* () {
    yield* patchContentEntityMetadata(deps, {
      contentEntityId,
      metadataPatch: {
        canonical_fingerprint: fingerprint,
        pdf_source_fingerprint: fingerprint,
      },
    });
    const { error } = yield* attemptWrite(() =>
      deps.storage.updateContentEntity(
        contentEntityId,
        { external_id: fingerprint },
        "Failed to patch PDF source fingerprint",
      ),
    );
    if (!error) return;
    if (!isUniqueConstraintError(error)) return yield* Effect.fail(error);
    deps.logger.warn(
      "[pdf-ingestion-runner] PDF fingerprint external ID patch conflicted; only metadata was patched",
      { jobId, contentEntityId },
    );
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        deps.logger.warn(
          "[pdf-ingestion-runner] PDF fingerprint patch failed",
          { jobId, contentEntityId, error },
        ),
      ),
    ),
  );
}

export async function findPdfContentEntityByFingerprint(
  deps: PdfContentEntityDeps,
  {
    finalContentEntityId,
    fingerprint,
  }: {
    finalContentEntityId: string;
    fingerprint: string;
  },
) {
  const storage = deps.storage;
  const idRow = await storage.findPdfContentEntityById(finalContentEntityId);
  if (idRow?.id) {
    return idRow;
  }

  return storage.findPdfContentEntityByFingerprint(fingerprint);
}

export async function loadPdfContentEntityForInitialize(
  deps: PdfContentEntityDeps,
  {
    contentEntityId,
  }: {
    contentEntityId: string;
  },
) {
  const data = await deps.storage.findPdfContentEntityById(contentEntityId);
  if (!data?.id) {
    throw new Error("Initialized PDF entity was not found");
  }

  return contentEntityRowToPdfEntity(data);
}

export async function insertCanonicalPdfContentEntity(
  deps: PdfContentEntityDeps,
  {
    contentEntityId,
    fingerprint,
    payload,
    pdfMetadataPatch,
    sourceUrl,
  }: {
    contentEntityId: string;
    fingerprint: string;
    payload: PdfInitializeSourceOptions["payload"];
    pdfMetadataPatch: PdfMetadata;
    sourceUrl?: string | null | undefined;
  },
) {
  const incomingMetadata = stripContentEntityColumns(payload?.metadata);
  const sourceUrls = getSourceUrlsForInitialize({ payload, sourceUrl });
  const metadata = {
    ...incomingMetadata,
    ...(pdfMetadataPatch ?? {}),
    ...(sourceUrls.length > 0 ? { source_urls: sourceUrls } : {}),
    canonical_fingerprint: fingerprint,
    pdf_source_fingerprint: fingerprint,
  };

  await deps.storage.insertContentEntity({
    id: contentEntityId,
    type: "pdf",
    external_id: fingerprint,
    user_id: null,
    lifecycle_status: "indexing-started",
    metadata,
  });
}
