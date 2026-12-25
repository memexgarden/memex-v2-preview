import { Effect } from "effect";
import type {
  PdfSourceStorageReference,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/handlers/types";
import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import type { PdfViewerDocument } from "./pdf-resolve";

type UploadPdfSourceForIngestion = (params: {
  sourceFileName?: string;
  bytes: Uint8Array;
  expectedUserId?: string;
}) => Promise<PdfSourceStorageReference>;

export function getPdfSelectorTargetContentId(
  entity: PdfContentEntity,
): string {
  return entity.id;
}

function getPdfSourceFileName(sourceUrl: string): string | undefined {
  const rawFileName = sourceUrl.split("/").pop()?.trim();
  if (!rawFileName) {
    return undefined;
  }

  try {
    return decodeURIComponent(rawFileName);
  } catch {
    return rawFileName;
  }
}

function isLocalPdfSourceUrl(sourceUrl: string): boolean {
  return sourceUrl.startsWith("file://");
}

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** Uploads the file of a PDF from the disk each time that the Effect runs. */
export function buildPdfUnsavedReference(params: {
  entity: PdfContentEntity;
  document: PdfViewerDocument;
  sourceUrl: string;
  uploadPdfSourceForIngestion?: UploadPdfSourceForIngestion;
  /** The account that saves. The upload is refused for another one. */
  expectedUserId: string | undefined;
}): Effect.Effect<SaveContentUnsavedReference | undefined, unknown> {
  return Effect.gen(function* () {
    const unsavedEntity = params.entity as PdfContentEntity & {
      unsaved?: boolean;
      contentEntityId?: string;
      userLibraryId?: string;
    };
    if (unsavedEntity.unsaved !== true) {
      return undefined;
    }

    const {
      unsaved: _unsaved,
      contentEntityId: _contentEntityId,
      userLibraryId: _userLibraryId,
      ...entity
    } = unsavedEntity;
    const reference: SaveContentUnsavedReference = {
      clientReferenceId: getPdfSelectorTargetContentId(params.entity),
      entity: {
        ...entity,
        type: "pdf",
        url: entity.url ?? params.sourceUrl,
        source_urls:
          entity.source_urls ??
          (params.sourceUrl ? [params.sourceUrl] : undefined),
      },
    };

    if (!isLocalPdfSourceUrl(params.sourceUrl)) {
      return reference;
    }

    const sourceFileName = getPdfSourceFileName(params.sourceUrl);
    const { expectedUserId, uploadPdfSourceForIngestion } = params;
    if (!uploadPdfSourceForIngestion) {
      return yield* Effect.fail(
        new Error(
          "Local unsaved PDF references require signed source upload support",
        ),
      );
    }

    const bytes = yield* attempt(() => params.document.getBytes());
    const pdfSourceStorage = yield* attempt(() =>
      uploadPdfSourceForIngestion({
        ...(sourceFileName ? { sourceFileName } : {}),
        bytes,
        ...(expectedUserId !== undefined && { expectedUserId }),
      }),
    );

    return { ...reference, pdfSourceStorage };
  });
}
