import { normalizeContentEntityOriginDateFields } from "@app/common/features/page-interactions/utils/content-entity-origin-date";
import type { PdfMetadata } from "../types";
import {
  isUniqueConstraintError,
  throwIfDatabaseError,
} from "./pdf-ingestion-errors";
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

export async function patchContentEntityMetadata(
  deps: PdfContentEntityDeps,
  {
    contentEntityId,
    metadataPatch,
  }: {
    contentEntityId: string;
    metadataPatch: PdfMetadata;
  },
) {
  const existingMetadata = await loadContentEntityMetadata(deps, {
    contentEntityId,
  });
  const { status: lifecycleStatus, ...metadataFields } = metadataPatch;
  const { status: _legacyStatus, ...storedMetadata } = existingMetadata ?? {};
  const update = {
    ...(Object.keys(metadataFields).length > 0
      ? {
          metadata: pdfMetadataObject(
            normalizeContentEntityOriginDateFields({
              ...storedMetadata,
              ...metadataFields,
            }),
          ),
        }
      : {}),
    ...(typeof lifecycleStatus === "string"
      ? { lifecycle_status: lifecycleStatus }
      : {}),
  };

  if (Object.keys(update).length > 0) {
    const { error } = await deps.storage.updateContentEntity(
      contentEntityId,
      update,
      "Failed to patch content entity metadata",
    );
    if (error) throw error;
  }
}

export async function patchPdfFileMetadataBestEffort(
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
) {
  if (!metadataPatch || typeof metadataPatch !== "object") {
    return;
  }

  try {
    await patchContentEntityMetadata(deps, {
      contentEntityId,
      metadataPatch,
    });
  } catch (error) {
    deps.logger.warn("[pdf-ingestion-runner] PDF file metadata patch failed", {
      jobId,
      contentEntityId,
      error,
    });
  }
}

export async function patchPdfSourceFingerprintBestEffort(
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
) {
  if (!fingerprint) {
    return;
  }

  try {
    const existingMetadata = await loadContentEntityMetadata(deps, {
      contentEntityId,
    });
    const metadata = {
      ...existingMetadata,
      canonical_fingerprint: fingerprint,
      pdf_source_fingerprint: fingerprint,
    };
    const { error: updateError } = await deps.storage.updateContentEntity(
      contentEntityId,
      {
        external_id: fingerprint,
        metadata,
      },
      "Failed to patch PDF source fingerprint",
    );

    if (isUniqueConstraintError(updateError)) {
      await patchContentEntityMetadata(deps, {
        contentEntityId,
        metadataPatch: {
          canonical_fingerprint: fingerprint,
          pdf_source_fingerprint: fingerprint,
        },
      });
      deps.logger.warn(
        "[pdf-ingestion-runner] PDF fingerprint external ID patch conflicted; only metadata was patched",
        { jobId, contentEntityId },
      );
      return;
    }

    throwIfDatabaseError(updateError, "Failed to patch PDF source fingerprint");
  } catch (error) {
    deps.logger.warn("[pdf-ingestion-runner] PDF fingerprint patch failed", {
      jobId,
      contentEntityId,
      error,
    });
  }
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
