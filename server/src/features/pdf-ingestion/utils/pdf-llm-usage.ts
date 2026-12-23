import type { PdfLlmUsage } from "../types";
import { pdfMetadataObject } from "./pdf-metadata-normalization";

export function emptyPdfLlmUsage() {
  return {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
  };
}

export function addPdfUsage(
  left: unknown = {},
  right: unknown = {},
): PdfLlmUsage {
  const leftUsage = pdfMetadataObject(left);
  const rightUsage = pdfMetadataObject(right);
  return {
    prompt_tokens:
      Number(leftUsage.prompt_tokens ?? 0) +
      Number(rightUsage.prompt_tokens ?? 0),
    completion_tokens:
      Number(leftUsage.completion_tokens ?? 0) +
      Number(rightUsage.completion_tokens ?? 0),
    total_tokens:
      Number(leftUsage.total_tokens ?? 0) +
      Number(rightUsage.total_tokens ?? 0),
  };
}

export function addUsageToMap(
  usageByJobId: Map<string, PdfLlmUsage>,
  jobId: string,
  usage: PdfLlmUsage,
) {
  usageByJobId.set(jobId, addPdfUsage(usageByJobId.get(jobId), usage));
}
