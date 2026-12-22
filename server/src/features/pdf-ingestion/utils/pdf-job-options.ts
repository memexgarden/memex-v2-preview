import type { Json } from "@app/common/storage/database.types";
import { pdfMetadataObject } from "./pdf-metadata-normalization";

export function getPdfIngestionJobOptions(jobRow: { options?: Json }) {
  return pdfMetadataObject(jobRow?.options);
}

export function getPdfIngestionJobSourceUrl(jobRow: { options?: Json }) {
  const sourceUrl = getPdfIngestionJobOptions(jobRow).source_url;
  if (typeof sourceUrl !== "string" || sourceUrl.trim().length === 0) {
    return null;
  }

  try {
    const parsedUrl = new URL(sourceUrl.trim());
    return parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:"
      ? parsedUrl.toString()
      : null;
  } catch {
    return null;
  }
}

function normalizePdfSourceFileName(sourceFileName: unknown) {
  const fallback = "source.pdf";
  const trimmed =
    typeof sourceFileName === "string" ? sourceFileName.trim() : "";
  if (!trimmed) {
    return fallback;
  }

  const withoutPath = trimmed.replaceAll("\\", "/").split("/").pop()?.trim();
  if (!withoutPath || withoutPath === "." || withoutPath === "..") {
    return fallback;
  }

  const printable = Array.from(withoutPath)
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint >= 32;
    })
    .join("");
  const sanitized = printable.replaceAll(/[^\w .()+,=@[\]{}~-]/g, "_").trim();
  return sanitized || fallback;
}

export function getPdfIngestionSourceFileName(jobRow: {
  options?: Json;
  source_storage_path: string;
}) {
  const options = getPdfIngestionJobOptions(jobRow);
  if (typeof options.source_file_name === "string") {
    return normalizePdfSourceFileName(options.source_file_name);
  }

  return normalizePdfSourceFileName(jobRow.source_storage_path);
}
