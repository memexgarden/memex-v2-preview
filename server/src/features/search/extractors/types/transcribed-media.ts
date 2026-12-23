import { extractScalarFields } from "~/features/core/utils/scalar-text";

export function extractTranscribedMediaFtsText(
  row: Record<string, unknown>,
): string {
  return extractScalarFields(row, ["description", "source_title"]);
}

export function extractTranscribedMediaEmbedText(
  row: Record<string, unknown>,
): string {
  return extractScalarFields(row, ["description"]);
}
