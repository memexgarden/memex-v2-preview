import { normalizePdfPublishedAt } from "@app/common/features/page-interactions/utils/normalize-pdf-published-at";
import type { PdfFileMetadata, PdfMetadata } from "../types";

export function pdfMetadataObject(value: unknown): PdfMetadata {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as PdfMetadata)
    : {};
}

export function normalizeMetadataString(
  value: unknown,
  maxLength: number = 4000,
) {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return null;
  }

  return normalized.slice(0, maxLength);
}

export function normalizeAuthors(value: unknown) {
  if (!Array.isArray(value)) {
    return [];
  }

  return [
    ...new Set(
      value
        .map((author) => normalizeMetadataString(author, 200))
        .filter((author) => author && author.length > 0),
    ),
  ].slice(0, 30);
}

export function normalizePublicationDate(value: unknown) {
  const normalized = normalizeMetadataString(value, 200);
  if (!normalized) {
    return null;
  }

  return normalizePdfPublishedAt(normalized) ? normalized : null;
}

function splitPdfAuthorMetadata(author: unknown) {
  const normalizedAuthor = normalizeMetadataString(author, 1000);
  if (!normalizedAuthor) {
    return [];
  }

  return normalizeAuthors(
    normalizedAuthor.split(/\s*(?:,|;|\band\b)\s*/i).map((item) => item.trim()),
  );
}

function looksLikeGenericPdfTitle(title: unknown) {
  const normalized = normalizeMetadataString(title, 500);
  if (!normalized) {
    return true;
  }

  const lower = normalized.toLowerCase();
  if (
    lower === "untitled pdf" ||
    lower === "untitled" ||
    lower === "source.pdf" ||
    lower === "full text" ||
    lower === "research article" ||
    lower === "microsoft word"
  ) {
    return true;
  }

  if (/^https?:\/\//i.test(normalized) || /^doi[:\s]/i.test(normalized)) {
    return true;
  }

  if (/^[^\s]+\.pdf$/i.test(normalized)) {
    return true;
  }

  return normalized.length < 4 || normalized.length > 240;
}

export function chooseBestPdfTitle({
  fileTitle,
  llmTitle,
  llmConfidence,
}: {
  fileTitle: string | null;
  llmTitle: string | null;
  llmConfidence: string;
}) {
  const normalizedFileTitle = normalizeMetadataString(fileTitle, 500);
  const normalizedLlmTitle = normalizeMetadataString(llmTitle, 500);
  const llmTitleUsable =
    normalizedLlmTitle &&
    !looksLikeGenericPdfTitle(normalizedLlmTitle) &&
    (llmConfidence === "high" || llmConfidence === "medium");
  const fileTitleUsable =
    normalizedFileTitle && !looksLikeGenericPdfTitle(normalizedFileTitle);

  if (llmTitleUsable) {
    return {
      title: normalizedLlmTitle,
      source: "llm_first_pages",
    };
  }

  if (fileTitleUsable) {
    return {
      title: normalizedFileTitle,
      source: "pdf_file_metadata",
    };
  }

  return {
    title: normalizedLlmTitle || normalizedFileTitle || "Untitled PDF",
    source: normalizedLlmTitle
      ? "llm_first_pages"
      : normalizedFileTitle
        ? "pdf_file_metadata"
        : "fallback",
  };
}

export function extractPdfFileMetadataPatch({
  fileMetadata,
  totalPages,
}: {
  fileMetadata: PdfFileMetadata;
  totalPages: number;
}) {
  try {
    const getMetadataString = (key: string) => {
      const value = fileMetadata[key as keyof PdfFileMetadata];
      return normalizeMetadataString(value);
    };
    const pdfFileMetadata = Object.fromEntries(
      Object.entries({
        Title: getMetadataString("Title"),
        Author: getMetadataString("Author"),
        Subject: getMetadataString("Subject"),
        Keywords: getMetadataString("Keywords"),
        Creator: getMetadataString("Creator"),
        Producer: getMetadataString("Producer"),
        CreationDate: getMetadataString("CreationDate"),
        ModDate: getMetadataString("ModDate"),
      }).filter(([, value]) => value != null),
    );
    const title = normalizeMetadataString(pdfFileMetadata.Title, 500);
    const authors = splitPdfAuthorMetadata(pdfFileMetadata.Author);
    const keywords = normalizeMetadataString(pdfFileMetadata.Keywords, 1000);
    const date = normalizeMetadataString(
      pdfFileMetadata.CreationDate ?? pdfFileMetadata.ModDate,
      200,
    );

    return {
      page_count: totalPages,
      pdf_file_metadata: pdfFileMetadata,
      ...(title && !looksLikeGenericPdfTitle(title) ? { title } : {}),
      ...(authors.length > 0 ? { authors } : {}),
      ...(keywords ? { keywords } : {}),
      ...(date ? { published_at: normalizePdfPublishedAt(date) } : {}),
    };
  } catch {
    return {
      page_count: totalPages,
      pdf_file_metadata: {},
    };
  }
}
