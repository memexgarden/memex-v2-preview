import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { BrowserFileServiceInterface } from "@/features/ui-environment/services/types";
import {
  decodePdfSourceFileName,
  type PdfViewerDocument,
} from "../utils/pdf-resolve";
import type { ViewerResolvedDocument } from "../types";

function getDocumentTitle(
  entity: ContentEntity | null | undefined,
): string | undefined {
  if (!entity || !("title" in entity)) {
    return undefined;
  }

  const title =
    typeof entity.title === "string" ? entity.title.trim() : undefined;
  return title || undefined;
}

function getPdfDownloadFilename(params: {
  entity: ContentEntity | null | undefined;
  sourceUrl: string | null | undefined;
}): string {
  const rawFilename =
    getDocumentTitle(params.entity) ||
    (params.sourceUrl &&
      decodePdfSourceFileName(params.sourceUrl.split(/[?#]/, 1)[0])) ||
    "document";
  const sanitizedFilename = rawFilename
    .replace(/\.pdf$/i, "")
    .replace(/[<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return `${sanitizedFilename || "document"}.pdf`;
}

function createPdfBlob(bytes: Uint8Array): Blob {
  const arrayBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(arrayBuffer).set(bytes);
  return new Blob([arrayBuffer], { type: "application/pdf" });
}

function downloadOriginalPdfEffect({
  browserFileService,
  document,
  entity,
  sourceUrl,
}: {
  browserFileService: Pick<
    BrowserFileServiceInterface,
    "createObjectUrl" | "revokeObjectUrl" | "triggerDownload"
  >;
  document: Pick<PdfViewerDocument, "getBytes">;
  entity: ContentEntity;
  sourceUrl: string;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const filename = getPdfDownloadFilename({ entity, sourceUrl });
    const pdfBytes = yield* Effect.tryPromise({
      try: () => document.getBytes(),
      catch: (error) => error,
    });
    yield* Effect.try({
      try: () => {
        const objectUrl = browserFileService.createObjectUrl(
          createPdfBlob(pdfBytes),
        );
        try {
          browserFileService.triggerDownload({ objectUrl, filename });
        } finally {
          window.setTimeout(
            () => browserFileService.revokeObjectUrl(objectUrl),
            0,
          );
        }
      },
      catch: (error) => error,
    });
  });
}

/**
 * Downloads the original file of the shown PDF. Fails after it reports and
 * shows a failure.
 */
export function downloadViewerPdfEffect({
  context,
  onDownloaded,
  resolvedDocument,
  signal,
}: {
  context: {
    bgModules: Pick<OptionsContextType["bgModules"], "errorHandling">;
    events: Pick<OptionsContextType["events"], "emitDetached">;
    services: Pick<OptionsContextType["services"], "browserFile">;
  };
  onDownloaded: () => void;
  resolvedDocument: ViewerResolvedDocument;
  signal: AbortSignal;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    yield* downloadOriginalPdfEffect({
      browserFileService: context.services.browserFile,
      document: resolvedDocument.document as PdfViewerDocument,
      entity: resolvedDocument.entity,
      sourceUrl: resolvedDocument.sourceUrl,
    });
    if (signal.aborted) {
      return;
    }
    onDownloaded();
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        context.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "content-viewer:download-original-pdf",
            errorClass: "red",
          },
        });
        context.events.emitDetached({
          type: "showError",
          errorCategory: "red",
          message:
            error instanceof Error
              ? error.message
              : "Failed to export original PDF",
        });
      }),
    ),
    Effect.uninterruptible,
  );
}
