import { Effect } from "effect";
import type {
  ContentEntity,
  PdfContentEntity,
} from "@app/common/features/page-interactions/types";
import { extractPdfXmpMetadataFromBytes } from "@/features/core/utils/pdf-xmp";
import { normalizePdfPublishedAt } from "@app/common/features/core/utils/content/normalize-pdf-published-at";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import { decodePdfBase64 } from "@/features/core/utils/pdf-bytes";
import { AccountChangedError } from "@/features/core/utils/require-current-account";

export type PdfImportPageInteractions = Pick<
  PageInteractionsBackgroundRemoteInterface,
  "fetchPdfBytesByUrl" | "saveContentEntity" | "uploadPdfSourceForIngestion"
>;

function getSyntheticLocalPdfUrl(file: Pick<File, "name">): string {
  return `file:///memex-uploaded/${encodeURIComponent(file.name)}`;
}

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** The account that asked for an import. */
export type ImportAccount = {
  /** The upload and the save are refused for another account. */
  expectedUserId?: string;
  /** False after the account changed. Then the import sends nothing more. */
  isSameAccount?: () => boolean;
};

export function importPdfToLibrary(
  params: {
    url?: string;
    localFile?: File | null;
    pageInteractions: PdfImportPageInteractions;
    onMetadataExtracted?: (
      metadata: Pick<
        Partial<PdfContentEntity>,
        "title" | "authors" | "abstract" | "keywords" | "published_at"
      >,
    ) => void;
    waitForPdfUpload?: boolean;
  } & ImportAccount,
): Effect.Effect<ContentEntity, unknown> {
  const { expectedUserId, localFile, pageInteractions } = params;
  return Effect.gen(function* () {
    let sourceUrl = localFile
      ? getSyntheticLocalPdfUrl(localFile)
      : params.url?.trim() || "";
    if (!sourceUrl) {
      return yield* Effect.fail(
        new Error("PDF import requires a source URL or local file"),
      );
    }

    const fetchedPdf = localFile
      ? null
      : yield* attempt(() =>
          pageInteractions.fetchPdfBytesByUrl({ url: sourceUrl }),
        );
    if (fetchedPdf) {
      sourceUrl = fetchedPdf.sourceUrl;
    }

    const sourceFileName =
      localFile?.name || fetchedPdf?.sourceFileName || "source.pdf";
    const { metadata, pdfBytes, title } = yield* attempt(async () => {
      const pdfBytes = localFile
        ? new Uint8Array(await localFile.arrayBuffer())
        : decodePdfBase64(fetchedPdf?.pdfBase64 ?? "");
      const metadata = extractPdfXmpMetadataFromBytes(pdfBytes);
      const title = metadata?.title?.trim() || sourceFileName || "Untitled PDF";
      params.onMetadataExtracted?.({
        title,
        authors: metadata?.authors,
        abstract: metadata?.description,
        keywords: metadata?.keywords,
        published_at: normalizePdfPublishedAt(metadata?.date),
      });
      return { metadata, pdfBytes, title };
    });
    if (params.isSameAccount?.() === false) {
      return yield* Effect.fail(new AccountChangedError());
    }
    const pdfSourceStorage = yield* attempt(() =>
      pageInteractions.uploadPdfSourceForIngestion({
        sourceFileName,
        bytes: pdfBytes,
        ...(expectedUserId !== undefined && { expectedUserId }),
      }),
    );
    const now = Date.now();
    return yield* attempt(() =>
      pageInteractions.saveContentEntity({
        data: {
          type: "pdf",
          url: sourceUrl,
          title,
          authors: metadata?.authors,
          keywords: metadata?.keywords,
          published_at: normalizePdfPublishedAt(metadata?.date),
          status: "indexing-started",
          source_urls: [sourceUrl],
          ...(metadata ? { pdf_file_metadata: metadata.pdfFileMetadata } : {}),
          created_at: now,
          updated_at: now,
        } as Partial<PdfContentEntity>,
        ...(pdfSourceStorage ? { pdfSourceStorage } : {}),
        ...(params.waitForPdfUpload ? { waitForFetch: true } : {}),
        ...(expectedUserId !== undefined && { expectedUserId }),
      }),
    );
  });
}
