import { ObjectStorageError } from "@app/common/features/object-storage/types";
import { throwIfDatabaseError } from "./pdf-ingestion-errors";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import { hasPdfMagicBytes } from "./pdf-source-identity";

type PdfSourceObjectsDeps = Pick<
  PdfIngestionOperationContext,
  "storage" | "logger" | "sourceStorageBucket"
>;

/** The first account that stores a PDF owns its file. All other saves share it. */
const belongsToOtherSave = (error: unknown) =>
  error instanceof ObjectStorageError && error.code === "StorageConflict";

export async function uploadPdfSourceBytes(
  deps: PdfSourceObjectsDeps,
  {
    userId,
    sourceStoragePath,
    bytes,
  }: {
    userId: string;
    sourceStoragePath: string;
    bytes: Uint8Array;
  },
) {
  try {
    await deps.storage.uploadObject({
      bucket: deps.sourceStorageBucket,
      path: sourceStoragePath,
      ownerUserId: userId,
      bytes,
      contentType: "application/pdf",
      context: "Failed to upload source PDF",
    });
  } catch (error) {
    if (!belongsToOtherSave(error)) throw error;
    // A job that finds no file at this path reads its URL again.
    deps.logger.info(
      "[pdf-ingestion-runner] Another save stores this source PDF",
      { sourceStoragePath },
    );
  }
}

export async function downloadPdfSourceStorageBytes(
  deps: PdfSourceObjectsDeps,
  {
    bucket,
    storagePath,
  }: {
    bucket?: string;
    storagePath: string;
  },
) {
  const sourceBucket = bucket || deps.sourceStorageBucket;
  const { data, error } = await deps.storage.downloadObject({
    bucket: sourceBucket,
    path: storagePath,
  });
  throwIfDatabaseError(error, "Failed to download source PDF");
  if (!data) throw new Error("Source PDF download returned no data");

  const sourceBytes = new Uint8Array(await data.arrayBuffer());
  if (sourceBytes.byteLength === 0) {
    throw new Error("Downloaded PDF source bytes are empty");
  }
  if (!hasPdfMagicBytes(sourceBytes)) {
    throw new Error("Downloaded PDF source is not a PDF");
  }

  return sourceBytes;
}

export async function removePdfSourceObjectBestEffort(
  deps: PdfSourceObjectsDeps,
  {
    bucket,
    storagePath,
    context,
  }: {
    bucket?: string;
    storagePath: string;
    context: string;
  },
) {
  if (!storagePath) {
    return;
  }

  const error = await deps.storage.removeObjects({
    bucket: bucket || deps.sourceStorageBucket,
    paths: [storagePath],
  });
  if (error) {
    deps.logger.warn(
      "[pdf-ingestion-runner] Failed to remove PDF source object",
      { context, storagePath, error },
    );
  }
}

export async function canonicalizePdfSourceObjectBestEffort(
  deps: PdfSourceObjectsDeps,
  {
    userId,
    fromPath,
    toPath,
    bytes,
    jobId,
    bucket,
  }: {
    userId: string;
    fromPath: string;
    toPath: string;
    bytes: Uint8Array;
    jobId?: string;
    bucket?: string;
  },
) {
  const storage = deps.storage;
  if (!fromPath || !toPath || fromPath === toPath) {
    return toPath;
  }

  const sourceBucket = bucket || deps.sourceStorageBucket;
  const moveError = await storage.moveObject({
    bucket: sourceBucket,
    fromPath,
    toPath,
  });
  if (!moveError) {
    return toPath;
  }

  // The gateway accounts for a pending upload and its final copy as
  // one file and removes the pending object when the transfer succeeds.
  const pendingSourcePath = fromPath.startsWith("pending/")
    ? fromPath
    : undefined;
  let uploadError = null;
  try {
    await storage.uploadObject({
      bucket: sourceBucket,
      path: toPath,
      ownerUserId: userId,
      pendingSourcePath,
      bytes,
      contentType: "application/pdf",
      context: "Failed to canonicalize PDF source",
    });
  } catch (error) {
    uploadError = error;
  }
  const isStored =
    !uploadError ||
    // The other save can still fail, so the file has to be there.
    (belongsToOtherSave(uploadError) &&
      !(await storage.downloadObject({ bucket: sourceBucket, path: toPath }))
        .error);
  if (isStored) {
    if (pendingSourcePath && !uploadError) return toPath;
    const removeError = await storage.removeObjects({
      bucket: sourceBucket,
      paths: [fromPath],
    });
    if (removeError) {
      deps.logger.warn(
        "[pdf-ingestion-runner] Failed to remove provisional PDF source",
        { jobId, storagePath: fromPath, error: removeError },
      );
    }
    return toPath;
  }

  deps.logger.warn("[pdf-ingestion-runner] Failed to canonicalize PDF source", {
    jobId,
    fromPath,
    toPath,
    moveError,
    uploadError,
  });
  return fromPath;
}
