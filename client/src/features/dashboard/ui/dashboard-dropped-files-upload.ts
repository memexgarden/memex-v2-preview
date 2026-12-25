import { Effect, Result } from "effect";
import {
  AccountChangedError,
  isAccountChangedError,
} from "@/features/core/utils/require-current-account";
import { trackAccount } from "@/features/core/utils/track-account";
import type { ImportAccount } from "@/features/core/utils/import-pdf-to-library";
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
  > & { state: Pick<ExtUIContextType["globalLogic"]["state"], "user"> };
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

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });
const attempt = <A>(work: () => A) =>
  Effect.try({ try: work, catch: (error) => error });

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function uploadImageFile(
  deps: DroppedFilesUploadDeps,
  {
    file,
    mimeType,
    expectedUserId,
    isSameAccount,
  }: {
    file: File;
    mimeType: string;
    isSameAccount: () => boolean;
  } & ImportAccount,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const imageId = yield* call(() =>
      deps.bgModules.pageInteractions.generateContentId(),
    );
    const tempId = `pending-image-upload:${imageId}`;
    const bytes = yield* call(() => file.arrayBuffer());
    const previewUrl = yield* attempt(() =>
      bytesToDataUrl(new Uint8Array(bytes), mimeType),
    );

    // The next account does not get the image of the previous one.
    if (!isSameAccount()) return yield* Effect.fail(new AccountChangedError());
    emitPendingUploadStarted(deps, {
      tempId,
      contentEntityId: imageId,
      previewUrl,
      fileName: file.name,
      createdAt: Date.now(),
      progress: 0,
    });

    yield* call(() =>
      deps.bgModules.imageSupport.uploadImage({
        id: imageId,
        bytes,
        mimeType,
        ...(expectedUserId !== undefined ? { expectedUserId } : {}),
        fileName: file.name,
        description: file.name,
        sourceTitle: file.name,
        progressEventId: tempId,
      }),
    ).pipe(
      Effect.flatMap(() =>
        isSameAccount() ? Effect.void : Effect.fail(new AccountChangedError()),
      ),
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (isAccountChangedError(error)) {
            deps.getEvents().emitDetached({
              type: "dashboardImageUploadCancelled",
              tempId,
            });
            return;
          }
          emitPendingUploadFailed(deps, tempId, getErrorMessage(error));
        }),
      ),
    );
    emitPendingUploadCompleted(deps, tempId);
  });
}

function importPdfFile(
  deps: DroppedFilesUploadDeps,
  {
    file,
    ...account
  }: { file: File; isSameAccount: () => boolean } & ImportAccount,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const contentId = yield* call(() =>
      deps.bgModules.pageInteractions.generateContentId(),
    );
    const tempId = `pending-pdf-import:${contentId}`;
    deps.getEvents().emitDetached({
      type: "dashboardPdfImportStarted",
      tempId,
      fileName: file.name,
      createdAt: Date.now(),
    });

    yield* Effect.gen(function* () {
      const { importPdfToLibrary } = yield* call(
        () => import("@/features/core/utils/import-pdf-to-library"),
      );
      const entity = yield* importPdfToLibrary({
        localFile: file,
        pageInteractions: deps.bgModules.pageInteractions,
        ...account,
        onMetadataExtracted: (metadata) => {
          if (!account.isSameAccount()) return;
          deps.getEvents().emitDetached({
            type: "dashboardPdfImportMetadataReady",
            tempId,
            metadata,
          });
        },
      });
      // The next account does not get the PDF of the previous one.
      if (!account.isSameAccount()) {
        return yield* Effect.fail(new AccountChangedError());
      }
      yield* attempt(() => {
        deps.getEvents().emitDetached({
          type: "dashboardPdfImportCompleted",
          tempId,
          entity,
        });
        deps.globalLogic.addContentEntitiesToCache([entity]);
      });
    }).pipe(
      // The next account sees neither the card nor the failure.
      Effect.mapError((error) =>
        account.isSameAccount() ? error : new AccountChangedError(),
      ),
      Effect.tapError((error) =>
        Effect.sync(() =>
          deps.getEvents().emitDetached(
            isAccountChangedError(error)
              ? { type: "dashboardPdfImportCancelled", tempId }
              : {
                  type: "dashboardPdfImportFailed",
                  tempId,
                  errorMessage: getErrorMessage(error),
                },
          ),
        ),
      ),
    );
  });
}

/**
 * Uploads each dropped image and imports each dropped PDF, then shows one
 * result for all of them. Accepted files finish after the dashboard closes.
 */
export function uploadDashboardDroppedFiles(
  deps: DroppedFilesUploadDeps,
  files: FileList | File[],
  expectedUserId?: string,
): Effect.Effect<void, unknown> {
  const dropFiles = Array.from(files);
  const images = dropFiles.flatMap((file) => {
    const mimeType = getSupportedImageMimeType(file);
    return mimeType == null ? [] : [{ file, mimeType }];
  });
  const pdfs =
    expectedUserId === undefined ? dropFiles.filter(isSupportedPdfFile) : [];
  const userId = deps.globalLogic.state.user?.id;
  const isSameAccount = trackAccount(() => deps.globalLogic.state);
  const showResult = (errorCategory: "red" | "green", message: string) =>
    deps
      .getEvents()
      .emitDetached({ type: "showError", errorCategory, message });

  return Effect.gen(function* () {
    if (images.length === 0 && pdfs.length === 0) {
      showResult("red", "Drop a PDF, PNG, JPEG, GIF, WebP, or SVG file.");
      return;
    }

    deps.addActiveImageUploads(images.length);
    const collectErrors = (work: Effect.Effect<void, unknown>[]) =>
      Effect.forEach(work, Effect.result, { concurrency: "unbounded" }).pipe(
        Effect.map((results) =>
          results.flatMap((result) =>
            Result.isFailure(result) ? [result.failure] : [],
          ),
        ),
      );
    const [imageErrors, pdfErrors] = yield* Effect.all(
      [
        collectErrors(
          images.map((image) =>
            uploadImageFile(deps, {
              ...image,
              expectedUserId: expectedUserId ?? userId,
              isSameAccount,
            }),
          ),
        ),
        collectErrors(
          pdfs.map((file) =>
            importPdfFile(deps, {
              file,
              expectedUserId: userId,
              isSameAccount,
            }),
          ),
        ),
      ],
      { concurrency: "unbounded" },
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => deps.removeActiveImageUploads(images.length)),
      ),
    );
    // Only a caller that names the account waits for this failure.
    const accountChange =
      expectedUserId === undefined
        ? undefined
        : imageErrors.find(isAccountChangedError);
    if (!isSameAccount()) {
      if (accountChange) return yield* Effect.fail(accountChange);
      return;
    }
    const failures = [...imageErrors, ...pdfErrors].filter(
      (error) => !isAccountChangedError(error),
    );

    if (failures.length > 0) {
      const firstMessage = getErrorMessage(failures[0]);
      showResult(
        "red",
        failures.length === 1
          ? `Failed to import dropped file: ${firstMessage}`
          : `Failed to import ${failures.length} dropped files. First error: ${firstMessage}`,
      );
    }
    if (accountChange) return yield* Effect.fail(accountChange);
    if (failures.length === 0 && pdfErrors.length === 0 && pdfs.length > 0) {
      showResult(
        "green",
        pdfs.length === 1
          ? "Imported PDF into Memex."
          : `Imported ${pdfs.length} PDFs into Memex.`,
      );
    }
  }).pipe(Effect.uninterruptible);
}
