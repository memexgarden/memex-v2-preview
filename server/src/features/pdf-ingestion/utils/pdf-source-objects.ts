import { Effect } from "effect";
import { ObjectStorageError } from "@app/common/features/object-storage/types";
import { attempt, attemptSync, attemptWrite } from "../../core/utils/attempt";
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

export function uploadPdfSourceBytes(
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
): Effect.Effect<void, unknown> {
  return attemptWrite(() =>
    deps.storage.uploadObject({
      bucket: deps.sourceStorageBucket,
      path: sourceStoragePath,
      ownerUserId: userId,
      bytes,
      contentType: "application/pdf",
      context: "Failed to upload source PDF",
    }),
  ).pipe(
    Effect.asVoid,
    Effect.catchIf(belongsToOtherSave, () =>
      // A job that finds no file at this path reads its URL again.
      Effect.sync(() =>
        deps.logger.info(
          "[pdf-ingestion-runner] Another save stores this source PDF",
          { sourceStoragePath },
        ),
      ),
    ),
  );
}

export function downloadPdfSourceStorageBytes(
  deps: PdfSourceObjectsDeps,
  {
    bucket,
    storagePath,
  }: {
    bucket?: string;
    storagePath: string;
  },
): Effect.Effect<Uint8Array<ArrayBuffer>, unknown> {
  return Effect.gen(function* () {
    const { data, error } = yield* attempt(() =>
      deps.storage.downloadObject({
        bucket: bucket || deps.sourceStorageBucket,
        path: storagePath,
      }),
    );
    yield* attemptSync(() =>
      throwIfDatabaseError(error, "Failed to download source PDF"),
    );
    if (!data) {
      return yield* Effect.fail(
        new Error("Source PDF download returned no data"),
      );
    }

    const sourceBytes = new Uint8Array(
      yield* attempt(() => data.arrayBuffer()),
    );
    if (sourceBytes.byteLength === 0) {
      return yield* Effect.fail(
        new Error("Downloaded PDF source bytes are empty"),
      );
    }
    if (!hasPdfMagicBytes(sourceBytes)) {
      return yield* Effect.fail(
        new Error("Downloaded PDF source is not a PDF"),
      );
    }
    return sourceBytes;
  });
}

export function removePdfSourceObjectBestEffort(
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
): Effect.Effect<void, unknown> {
  if (!storagePath) return Effect.void;
  return attemptWrite(() =>
    deps.storage.removeObjects({
      bucket: bucket || deps.sourceStorageBucket,
      paths: [storagePath],
    }),
  ).pipe(
    Effect.map((error) => {
      if (error) {
        deps.logger.warn(
          "[pdf-ingestion-runner] Failed to remove PDF source object",
          { context, storagePath, error },
        );
      }
    }),
  );
}

export function canonicalizePdfSourceObjectBestEffort(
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
): Effect.Effect<string, unknown> {
  if (!fromPath || !toPath || fromPath === toPath) {
    return Effect.succeed(toPath);
  }

  const { storage } = deps;
  const sourceBucket = bucket || deps.sourceStorageBucket;
  // The gateway accounts for a pending upload and its final copy as
  // one file and removes the pending object when the transfer succeeds.
  const pendingSourcePath = fromPath.startsWith("pending/")
    ? fromPath
    : undefined;
  return Effect.gen(function* () {
    const moveError = yield* attempt(() =>
      storage.moveObject({ bucket: sourceBucket, fromPath, toPath }),
    );
    if (!moveError) return toPath;

    const uploadError = yield* attempt(() =>
      storage.uploadObject({
        bucket: sourceBucket,
        path: toPath,
        ownerUserId: userId,
        pendingSourcePath,
        bytes,
        contentType: "application/pdf",
        context: "Failed to canonicalize PDF source",
      }),
    ).pipe(
      Effect.as(null),
      Effect.catch((error) => Effect.succeed(error)),
    );
    if (!uploadError && pendingSourcePath) return toPath;

    let isStored = !uploadError;
    if (belongsToOtherSave(uploadError)) {
      // The other save can still fail, so the file has to be there.
      const stored = yield* attempt(() =>
        storage.downloadObject({ bucket: sourceBucket, path: toPath }),
      );
      isStored = !stored.error;
    }
    if (!isStored) {
      deps.logger.warn(
        "[pdf-ingestion-runner] Failed to canonicalize PDF source",
        { jobId, fromPath, toPath, moveError, uploadError },
      );
      return fromPath;
    }

    const removeError = yield* attempt(() =>
      storage.removeObjects({ bucket: sourceBucket, paths: [fromPath] }),
    );
    if (removeError) {
      deps.logger.warn(
        "[pdf-ingestion-runner] Failed to remove provisional PDF source",
        { jobId, storagePath: fromPath, error: removeError },
      );
    }
    return toPath;
  }).pipe(Effect.uninterruptible);
}
