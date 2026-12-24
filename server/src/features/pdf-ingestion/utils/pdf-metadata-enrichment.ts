import { Effect } from "effect";
import { attemptSync, databaseStep } from "../../core/utils/attempt";
import { normalizePdfPublishedAt } from "@app/common/features/core/utils/content/normalize-pdf-published-at";
import {
  loadContentEntityMetadata,
  patchContentEntityMetadata,
} from "./pdf-content-entity-operations";
import type { PdfMetadata } from "../types";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import { emptyPdfLlmUsage } from "./pdf-llm-usage";
import {
  PDF_METADATA_EXTRACTION_PAGE_LIMIT,
  hasCompletedPdfMetadataExtraction,
  getPdfMetadataRequiredPageCount,
  PDF_METADATA_EXTRACTION_MAX_CHARS,
  PDF_GENERATED_ABSTRACT_TARGET_WORDS,
} from "./pdf-metadata-extraction-progress";
import { parsePdfMetadataExtractionResponse } from "./pdf-metadata-extraction-response";
import {
  normalizeMetadataString,
  pdfMetadataObject,
  normalizePublicationDate,
  chooseBestPdfTitle,
  normalizeAuthors,
} from "./pdf-metadata-normalization";
import { openRouterChat } from "./pdf-open-router-chat";

type PdfMetadataEnrichmentDeps = Pick<
  PdfIngestionOperationContext,
  "storage" | "logger" | "openRouter" | "openRouterHeaders"
>;

function buildMetadataRequest({
  existingMetadata,
  pageRows,
  requiredPageCount,
}: {
  existingMetadata: PdfMetadata;
  pageRows: Awaited<
    ReturnType<
      PdfMetadataEnrichmentDeps["storage"]["listDocumentPagesForMetadata"]
    >
  >;
  requiredPageCount: number;
}) {
  const pageTexts = (pageRows ?? [])
    .map((page) => ({
      pageNumber: page.page_number,
      text:
        normalizeMetadataString(page.text, PDF_METADATA_EXTRACTION_MAX_CHARS) ??
        "",
    }))
    .filter((page) => page.text.length > 0);

  const pageTextByNumber = new Map(
    pageTexts.map((page) => [page.pageNumber, page.text]),
  );
  const hasRequiredFirstPageText = Array.from(
    { length: requiredPageCount },
    (_unused, index) => index + 1,
  ).every((pageNumber) => pageTextByNumber.has(pageNumber));

  if (!hasRequiredFirstPageText) {
    return { skippedReason: "first-pages-not-ready" };
  }

  const fileMetadata = pdfMetadataObject(existingMetadata.pdf_file_metadata);
  const fileTitle = normalizeMetadataString(
    fileMetadata.Title ?? fileMetadata.title ?? existingMetadata.title,
    500,
  );
  const existingAuthors = Array.isArray(existingMetadata.authors)
    ? existingMetadata.authors.join(", ")
    : null;
  const fileAuthor = normalizeMetadataString(
    fileMetadata.Author ?? fileMetadata.author ?? existingAuthors,
    500,
  );
  const fileKeywords = normalizeMetadataString(
    fileMetadata.Keywords ?? fileMetadata.keywords ?? existingMetadata.keywords,
    1000,
  );
  const fileDate = normalizePublicationDate(
    fileMetadata.Date ??
      fileMetadata["dc:date"] ??
      fileMetadata.CreationDate ??
      fileMetadata.ModDate ??
      (typeof existingMetadata.published_at === "number"
        ? new Date(existingMetadata.published_at).toISOString()
        : undefined),
  );
  const prompt = [
    "You are extracting bibliographic metadata from the first pages of a PDF.",
    "Return only valid JSON with this exact shape:",
    '{"title": string | null, "authors": string[], "date": string | null, "abstract": string | null, "abstract_source": "explicit" | "generated" | null, "confidence": {"title": "low" | "medium" | "high", "authors": "low" | "medium" | "high", "date": "low" | "medium" | "high", "abstract": "low" | "medium" | "high"}}',
    "Rules:",
    "- Prefer a title visibly presented as the document/article/paper title.",
    "- Do not use running headers, journal names, DOI lines, URLs, file names, or section headings as title.",
    "- Authors should be personal or organizational authors listed near the title.",
    "- Date should be the publication date, issue date, or article date shown in the document. Do not use download, access, print, copyright-only, or PDF creation dates unless no better document date exists.",
    `- If an explicit abstract is present, copy or lightly clean it and set abstract_source to "explicit".`,
    `- If no explicit abstract is present, create a concise ~${PDF_GENERATED_ABSTRACT_TARGET_WORDS}-word abstract from the provided first pages and set abstract_source to "generated".`,
    '- For abstract text, never use framing language such as "This document", "This article", "This paper", or "The document"; talk factually about the content itself.',
    "- Do not repeat the title or author names in the abstract.",
    "- Do not repeat ads, discounts, promotional offers, sponsorships, coupon codes, or similar promotional material in the abstract.",
    "- The abstract should give an overview of the content itself.",
    "- If uncertain, use null or empty arrays and low confidence.",
    "",
    "PDF file metadata:",
    `Title: ${fileTitle ?? ""}`,
    `Author: ${fileAuthor ?? ""}`,
    `Keywords: ${fileKeywords ?? ""}`,
    `Date: ${fileDate ?? ""}`,
    "",
    ...pageTexts.map((page) => `Page ${page.pageNumber}:\n${page.text}`),
  ].join("\n");

  return {
    prompt,
    fileTitle,
    fileAuthor,
    fileDate,
    pageNumbers: pageTexts.map((page) => page.pageNumber),
  };
}

/** Builds the request for the model, or says why none is needed. */
function prepareMetadataRequest(
  deps: PdfMetadataEnrichmentDeps,
  {
    contentEntityId,
    totalPages = PDF_METADATA_EXTRACTION_PAGE_LIMIT,
  }: { contentEntityId: string; totalPages?: number },
) {
  return Effect.gen(function* () {
    const existingMetadata = yield* databaseStep(() =>
      loadContentEntityMetadata(deps, { contentEntityId }),
    );
    if (hasCompletedPdfMetadataExtraction(existingMetadata)) {
      return { skippedReason: "already-extracted" };
    }
    const requiredPageCount = getPdfMetadataRequiredPageCount(totalPages);
    if (requiredPageCount === 0) {
      return { skippedReason: "no-pages" };
    }
    const pageRows = yield* databaseStep(() =>
      deps.storage.listDocumentPagesForMetadata(
        contentEntityId,
        requiredPageCount,
      ),
    );
    return yield* attemptSync(() =>
      buildMetadataRequest({ existingMetadata, pageRows, requiredPageCount }),
    );
  });
}

function buildMetadataPatch(
  answer: string,
  file: Exclude<
    ReturnType<typeof buildMetadataRequest>,
    { skippedReason: string }
  >,
) {
  const { fileTitle, fileAuthor, fileDate } = file;
  const extraction = parsePdfMetadataExtractionResponse(answer);
  if (!extraction) {
    throw new Error("PDF metadata extraction returned invalid JSON");
  }

  const chosenTitle = chooseBestPdfTitle({
    fileTitle,
    llmTitle: extraction.title,
    llmConfidence: extraction.confidence.title,
  });
  const authors =
    extraction.authors.length > 0
      ? extraction.authors
      : normalizeAuthors([fileAuthor]);
  const date = extraction.date ?? fileDate;
  const publishedAt = normalizePdfPublishedAt(date);
  const extractedAt = new Date().toISOString();
  const { date: _dateConfidence, ...pdfLlmConfidence } = extraction.confidence;
  return {
    title: chosenTitle.title,
    authors,
    ...(publishedAt ? { published_at: publishedAt } : {}),
    abstract: extraction.abstract ?? null,
    abstract_source: extraction.abstract_source,
    pdf_llm_metadata: {
      title: extraction.title,
      authors: extraction.authors,
      abstract: extraction.abstract,
      abstract_source: extraction.abstract_source,
      confidence: pdfLlmConfidence,
      extracted_from_pages: file.pageNumbers,
      extracted_at: extractedAt,
    },
    pdf_title_candidates: {
      chosen: chosenTitle.title,
      chosen_source: chosenTitle.source,
      file_metadata_title: fileTitle,
      llm_title: extraction.title,
    },
    pdf_metadata_extraction_error: null,
  };
}

/** A stop ends the model request, but not the store of its answer. */
export function enrichPdfMetadataFromFirstPages(
  deps: PdfMetadataEnrichmentDeps,
  input: { contentEntityId: string; model: string; totalPages?: number },
) {
  const { contentEntityId, model } = input;
  return Effect.gen(function* () {
    const request = yield* prepareMetadataRequest(deps, input);
    if ("skippedReason" in request) {
      return {
        usage: emptyPdfLlmUsage(),
        extracted: false,
        skippedReason: request.skippedReason,
      };
    }
    const response = yield* openRouterChat(deps, {
      model,
      processingJobId: `pdf-metadata:${contentEntityId}`,
      messages: [{ role: "user", content: request.prompt }],
    });
    const metadataPatch = yield* attemptSync(() =>
      buildMetadataPatch(response.content, request),
    );
    yield* databaseStep(() =>
      patchContentEntityMetadata(deps, { contentEntityId, metadataPatch }),
    );
    return { usage: response.usage, extracted: true };
  }).pipe(Effect.uninterruptible);
}

export function enrichPdfMetadataFromFirstPagesBestEffort(
  deps: PdfMetadataEnrichmentDeps,
  {
    contentEntityId,
    model,
    totalPages,
    jobId,
  }: {
    contentEntityId: string;
    model: string;
    totalPages: number;
    jobId?: string;
  },
) {
  return enrichPdfMetadataFromFirstPages(deps, {
    contentEntityId,
    model,
    totalPages,
  }).pipe(
    Effect.catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      deps.logger.error("[pdf-ingestion-runner] Metadata extraction failed", {
        jobId,
        contentEntityId,
        error,
      });
      return databaseStep(() =>
        patchContentEntityMetadata(deps, {
          contentEntityId,
          metadataPatch: { pdf_metadata_extraction_error: message },
        }),
      ).pipe(
        Effect.catch((patchError) =>
          Effect.sync(() =>
            deps.logger.error(
              "[pdf-ingestion-runner] Metadata extraction error patch failed",
              { jobId, contentEntityId, error: patchError },
            ),
          ),
        ),
        Effect.as({
          usage: emptyPdfLlmUsage(),
          extracted: false,
          error: message,
        }),
      );
    }),
  );
}
