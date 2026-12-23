import { extractScalarFields } from "~/features/core/utils/scalar-text";

export function extractPdfFtsText(row: Record<string, unknown>): string {
  return extractScalarFields(row, ["title", "keywords", "author"]);
}

export function extractPdfEmbedText(row: Record<string, unknown>): string {
  return extractScalarFields(row, ["title"]);
}
