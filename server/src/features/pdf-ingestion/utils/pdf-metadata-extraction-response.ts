import type { PdfMetadata } from "../types";
import {
  pdfMetadataObject,
  normalizeMetadataString,
  normalizeAuthors,
  normalizePublicationDate,
} from "./pdf-metadata-normalization";

function normalizeConfidence(value: unknown) {
  return value === "high" || value === "medium" || value === "low"
    ? value
    : "low";
}

function normalizeAbstractSource(value: unknown) {
  return value === "explicit" || value === "generated" ? value : null;
}

function escapeLooseBackslashesInJsonStrings(jsonText: string) {
  let result = "";
  let inString = false;

  for (let index = 0; index < jsonText.length; index += 1) {
    const char = jsonText[index];

    if (!inString) {
      result += char;
      if (char === '"') {
        inString = true;
      }
      continue;
    }

    if (char === '"') {
      result += char;
      inString = false;
      continue;
    }

    if (char !== "\\") {
      result += char;
      continue;
    }

    const next = jsonText[index + 1];
    if (
      next === '"' ||
      next === "\\" ||
      next === "/" ||
      next === "f" ||
      next === "n" ||
      next === "r" ||
      next === "t"
    ) {
      result += `${char}${next}`;
      index += 1;
      continue;
    }

    if (
      next === "u" &&
      /^[0-9a-fA-F]{4}$/.test(jsonText.slice(index + 2, index + 6))
    ) {
      result += jsonText.slice(index, index + 6);
      index += 5;
      continue;
    }

    result += "\\\\";
  }

  return result;
}

function parseJsonObjectCandidate(candidate: string): PdfMetadata | null {
  try {
    const parsed: unknown = JSON.parse(candidate);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as PdfMetadata)
      : null;
  } catch {
    // Retry with loose backslashes escaped, such as the one in \sqrt.
    // This repair runs only if the first JSON parse fails.
  }

  try {
    const parsed: unknown = JSON.parse(
      escapeLooseBackslashesInJsonStrings(candidate),
    );
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as PdfMetadata)
      : null;
  } catch {
    return null;
  }
}

function extractJsonObject(text: string): PdfMetadata | null {
  const trimmed = (text ?? "").trim();
  if (!trimmed) {
    return null;
  }

  const parsed = parseJsonObjectCandidate(trimmed);
  if (parsed) {
    return parsed;
  }

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    const parsedFence = parseJsonObjectCandidate(fencedMatch[1].trim());
    if (parsedFence) {
      return parsedFence;
    }
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    return null;
  }

  return parseJsonObjectCandidate(trimmed.slice(firstBrace, lastBrace + 1));
}

export function parsePdfMetadataExtractionResponse(text: string) {
  const parsed = extractJsonObject(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const confidence = pdfMetadataObject(parsed.confidence);
  const title = normalizeMetadataString(parsed.title, 500);
  const authors = normalizeAuthors(parsed.authors);
  const abstract = normalizeMetadataString(parsed.abstract, 3000);
  const abstractSource = normalizeAbstractSource(parsed.abstract_source);
  const date = normalizePublicationDate(parsed.date);

  return {
    title,
    authors,
    date,
    abstract,
    abstract_source: abstract ? (abstractSource ?? "generated") : null,
    confidence: {
      title: normalizeConfidence(confidence.title),
      authors: normalizeConfidence(confidence.authors),
      date: normalizeConfidence(confidence.date),
      abstract: normalizeConfidence(confidence.abstract),
    },
  };
}
