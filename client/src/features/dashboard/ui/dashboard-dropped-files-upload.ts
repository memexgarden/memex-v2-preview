import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { bytesToDataUrl } from "@app/common/features/core/utils/blob-utils";
import {
  getSupportedImageMimeType,
  isSupportedPdfFile,
} from "../utils/dashboard-drop-files";

/** What the drop import of the dashboard uses. The Logic owns the upload count. */
export type DroppedFilesUploadDeps = {
  bgModules: Pick<
    ExtUIContextType["bgModules"],
    "pageInteractions" | "imageSupport"
  >;
  globalLogic: Pick<
    ExtUIContextType["globalLogic"],
    "addContentEntitiesToCache"
  >;
  /** The events of the current inputs, read at each emit. */
  getEvents: () => Pick<ExtUIContextType["events"], "emitDetached">;
  addActiveImageUploads: (count: number) => void;
  removeActiveImageUploads: (count: number) => void;
};

function emitPendingUploadStarted(
  deps: Pick<DroppedFilesUploadDeps, "getEvents">,
  params: {
    tempId: string;
    contentEntityId: string;
    previewUrl: string;
    fileName: string;
    createdAt: number;
    progress: number;
  },
) {
  deps.getEvents().emitDetached({
    type: "dashboardImageUploadStarted",
    ...params,
  });
}

function emitPendingUploadCompleted(
  deps: Pick<DroppedFilesUploadDeps, "getEvents">,
  tempId: string,
) {
  deps.getEvents().emitDetached({
    type: "dashboardImageUploadCompleted",
    tempId,
  });
}

function emitPendingUploadFailed(
  deps: Pick<DroppedFilesUploadDeps, "getEvents">,
  tempId: string,
  errorMessage: string,
) {
  deps.getEvents().emitDetached({
    type: "dashboardImageUploadFailed",
    tempId,
    errorMessage,
  });
}

export async function uploadDashboardDroppedFiles(
  deps: DroppedFilesUploadDeps,
  files: FileList | File[],
  expectedUserId?: string,
): Promise<void> {
  const dropFiles = Array.from(files);
  const supportedImageFiles = dropFiles
    .map((file) => ({
      file,
      mimeType: getSupportedImageMimeType(file),
    }))
    .filter(
      (
        value,
      ): value is {
        file: File;
        mimeType: string;
      } => value.mimeType != null,
    );
  const supportedPdfFiles =
    expectedUserId === undefined
      ? dropFiles.filter((file) => isSupportedPdfFile(file))
      : [];

  if (supportedImageFiles.length === 0 && supportedPdfFiles.length === 0) {
    deps.getEvents().emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "Drop a PDF, PNG, JPEG, GIF, WebP, or SVG file.",
    });
    return;
  }

  deps.addActiveImageUploads(supportedImageFiles.length);

  try {
    const imageUploadsPromise = Promise.allSettled(
      supportedImageFiles.map(async ({ file, mimeType }) => {
        const imageId =
          await deps.bgModules.pageInteractions.generateContentId();
        const tempId = `pending-image-upload:${imageId}`;
        const bytes = await file.arrayBuffer();
        const previewUrl = bytesToDataUrl(new Uint8Array(bytes), mimeType);
        const createdAt = Date.now();

        emitPendingUploadStarted(deps, {
          tempId,
          contentEntityId: imageId,
          previewUrl,
          fileName: file.name,
          createdAt,
          progress: 0,
        });

        try {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's dropped image uploads also after the dashboard closes.
          const result = await deps.bgModules.imageSupport.uploadImage({
            id: imageId,
            bytes,
            mimeType,
            ...(expectedUserId !== undefined ? { expectedUserId } : {}),
            fileName: file.name,
            description: file.name,
            sourceTitle: file.name,
            progressEventId: tempId,
          });

          emitPendingUploadCompleted(deps, tempId);
          return result;
        } catch (error) {
          if (isAccountChangedError(error)) {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the pending upload card that the start event showed ends also after the dashboard closes.
            deps.getEvents().emitDetached({
              type: "dashboardImageUploadCancelled",
              tempId,
            });
            throw error;
          }
          emitPendingUploadFailed(
            deps,
            tempId,
            error instanceof Error ? error.message : String(error),
          );
          throw error;
        }
      }),
    );
    const pdfImportsPromise = Promise.allSettled(
      supportedPdfFiles.map(async (file) => {
        const tempId = `pending-pdf-import:${await deps.bgModules.pageInteractions.generateContentId()}`;
        const createdAt = Date.now();
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's dropped PDF imports also after the dashboard closes, and its pending card starts.
        deps.getEvents().emitDetached({
          type: "dashboardPdfImportStarted",
          tempId,
          fileName: file.name,
          createdAt,
        });

        try {
          const { importPdfToLibrary } =
            await import("@/features/core/utils/import-pdf-to-library");
          const importedEntity = await importPdfToLibrary({
            localFile: file,
            pageInteractions: deps.bgModules.pageInteractions,
            onMetadataExtracted: (metadata) => {
              deps.getEvents().emitDetached({
                type: "dashboardPdfImportMetadataReady",
                tempId,
                metadata,
              });
            },
          });
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the pending import card ends with the imported PDF also after the dashboard closes.
          deps.getEvents().emitDetached({
            type: "dashboardPdfImportCompleted",
            tempId,
            entity: importedEntity,
          });
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the imported PDF goes into the global content cache also after the dashboard closes.
          deps.globalLogic.addContentEntitiesToCache([importedEntity]);
          return importedEntity;
        } catch (error) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the pending import card ends with the failure also after the dashboard closes.
          deps.getEvents().emitDetached({
            type: "dashboardPdfImportFailed",
            tempId,
            errorMessage:
              error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
      }),
    );

    const [uploads, pdfImports] = await Promise.all([
      imageUploadsPromise,
      pdfImportsPromise,
    ]);
    const cancelledUpload = uploads.find(
      (result): result is PromiseRejectedResult =>
        result.status === "rejected" && isAccountChangedError(result.reason),
    );
    const failedUploads = uploads.filter(
      (result): result is PromiseRejectedResult =>
        result.status === "rejected" && !isAccountChangedError(result.reason),
    );
    const failedPdfImports = pdfImports.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );

    if (failedUploads.length === 0 && failedPdfImports.length === 0) {
      if (cancelledUpload) throw cancelledUpload.reason;
      if (supportedPdfFiles.length > 0) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user sees the result of the dropped file import also after the dashboard closes.
        deps.getEvents().emitDetached({
          type: "showError",
          errorCategory: "green",
          message:
            supportedPdfFiles.length === 1
              ? "Imported PDF into Memex."
              : `Imported ${supportedPdfFiles.length} PDFs into Memex.`,
        });
      }
      return;
    }

    const firstError = failedUploads[0]?.reason ?? failedPdfImports[0]?.reason;
    const firstErrorMessage =
      firstError instanceof Error ? firstError.message : String(firstError);
    const totalFailures = failedUploads.length + failedPdfImports.length;

    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user sees the failure of the dropped file import also after the dashboard closes.
    deps.getEvents().emitDetached({
      type: "showError",
      errorCategory: "red",
      message:
        totalFailures === 1
          ? `Failed to import dropped file: ${firstErrorMessage}`
          : `Failed to import ${totalFailures} dropped files. First error: ${firstErrorMessage}`,
    });
    if (cancelledUpload) throw cancelledUpload.reason;
  } finally {
    deps.removeActiveImageUploads(supportedImageFiles.length);
  }
}
