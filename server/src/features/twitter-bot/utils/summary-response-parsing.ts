import type {
  StructuredVideoSummary,
  StructuredVideoSummaryPoint,
} from "@app/common/features/page-interactions/types";
import {
  normalizeStructuredVideoSummary,
  normalizeStructuredVideoSummaryPoint,
} from "@app/common/features/page-interactions/utils/video-summary-data";
import { jsonrepair } from "jsonrepair";
import { normalizeWhitespace } from "./summary-transcript-windows";

type SummaryKeyPoint = {
  text: string;
  sources: number[];
};

export type SummaryDocument = {
  summary: string;
  keyPoints: SummaryKeyPoint[];
};

export type StructuredVideoSummaryCandidate = StructuredVideoSummaryPoint & {
  interestingness_reason: string;
};

function extractJsonObject(content: string): string | null {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");

  if (start === -1 || end === -1 || end <= start) {
    return null;
  }

  return content.slice(start, end + 1);
}

function stripMarkdownJsonCodeFence(content: string): string {
  const trimmedContent = content.trim();
  const fencedJsonMatch = trimmedContent.match(
    /```(?:json)?\s*([\s\S]*?)\s*```/i,
  );

  if (!fencedJsonMatch?.[1]) {
    return trimmedContent;
  }

  return fencedJsonMatch[1].trim();
}

function parseJsonPayload(content: string): unknown | null {
  const normalizedContent = stripMarkdownJsonCodeFence(content);
  const jsonObject = extractJsonObject(normalizedContent);
  if (!jsonObject) {
    return null;
  }

  try {
    return JSON.parse(jsonObject);
  } catch {
    try {
      return JSON.parse(jsonrepair(jsonObject));
    } catch {
      return null;
    }
  }
}

function parseSummaryKeyPointsFromLooseJson(
  jsonObject: string,
): SummaryKeyPoint[] {
  const keyPointsKeyIndex = jsonObject.indexOf('"keyPoints"');
  if (keyPointsKeyIndex === -1) {
    return [];
  }

  const arrayStart = jsonObject.indexOf("[", keyPointsKeyIndex);
  if (arrayStart === -1) {
    return [];
  }

  let depth = 0;
  let arrayEnd = -1;
  for (let index = arrayStart; index < jsonObject.length; index += 1) {
    const character = jsonObject[index];
    if (character === "[") {
      depth += 1;
    } else if (character === "]") {
      depth -= 1;
      if (depth === 0) {
        arrayEnd = index;
        break;
      }
    }
  }

  if (arrayEnd === -1) {
    return [];
  }

  const keyPointsArray = jsonObject.slice(arrayStart + 1, arrayEnd);
  const entryMatches = keyPointsArray.match(/\{[\s\S]*?\}/g) ?? [];

  return entryMatches
    .map((entry) => {
      const textMatch = entry.match(/"text"\s*:\s*"((?:\\.|[^"\\])*)"/s);
      const sourcesMatch = entry.match(/"sources"\s*:\s*\[([\s\S]*?)\]/);

      const text = textMatch
        ? normalizeWhitespace(JSON.parse(`"${textMatch[1]}"`))
        : "";
      const sources: number[] = sourcesMatch
        ? sourcesMatch[1]
            .split(",")
            .map((value) => Number.parseInt(value.trim(), 10))
            .filter((value) => Number.isFinite(value))
            .map((value) => Math.max(0, Math.floor(value)))
        : [];

      if (!text) {
        return null;
      }

      return {
        text,
        sources: Array.from(new Set(sources)).sort((a, b) => a - b),
      } satisfies SummaryKeyPoint;
    })
    .filter((entry): entry is SummaryKeyPoint => entry != null);
}

function parseSummaryDocumentFromLooseJson(
  jsonObject: string,
): SummaryDocument | null {
  const summaryMatch = jsonObject.match(
    /"summary"\s*:\s*([\s\S]*?)(?=,?\s*"keyPoints"\s*:)/,
  );
  if (!summaryMatch) {
    return null;
  }

  const rawSummary = summaryMatch[1].trim();
  let summary = "";

  if (rawSummary.startsWith('"') && rawSummary.endsWith('"')) {
    try {
      summary = normalizeWhitespace(JSON.parse(rawSummary));
    } catch {
      summary = normalizeWhitespace(rawSummary.slice(1, -1));
    }
  } else {
    summary = normalizeWhitespace(rawSummary.replace(/,$/, ""));
  }

  if (!summary) {
    return null;
  }

  return {
    summary,
    keyPoints: parseSummaryKeyPointsFromLooseJson(jsonObject),
  };
}

export function parseSummaryDocument(content: string): SummaryDocument | null {
  const normalizedContent = stripMarkdownJsonCodeFence(content);
  const jsonObject = extractJsonObject(normalizedContent);
  if (!jsonObject) {
    return null;
  }

  try {
    return parseSummaryDocumentFromJson(jsonObject);
  } catch {
    try {
      const repairedJsonObject = jsonrepair(jsonObject);
      return parseSummaryDocumentFromJson(repairedJsonObject);
    } catch {
      return parseSummaryDocumentFromLooseJson(jsonObject);
    }
  }
}

function parseSummaryDocumentFromJson(
  jsonObject: string,
): SummaryDocument | null {
  const parsed = JSON.parse(jsonObject) as {
    summary?: unknown;
    keyPoints?: unknown;
  };
  const summary = normalizeWhitespace(
    typeof parsed.summary === "string" ? parsed.summary : "",
  );
  const keyPoints = Array.isArray(parsed.keyPoints)
    ? parsed.keyPoints
        .map((entry) => {
          if (!entry || typeof entry !== "object") {
            return null;
          }

          const text = normalizeWhitespace(
            typeof (entry as { text?: unknown }).text === "string"
              ? (entry as { text: string }).text
              : "",
          );
          const sources = Array.isArray(
            (entry as { sources?: unknown }).sources,
          )
            ? (entry as { sources: unknown[] }).sources
                .filter(
                  (value): value is number =>
                    typeof value === "number" && Number.isFinite(value),
                )
                .map((value) => Math.max(0, Math.floor(value)))
            : [];

          if (!text) {
            return null;
          }

          return {
            text,
            sources: Array.from(new Set(sources)).sort((a, b) => a - b),
          } satisfies SummaryKeyPoint;
        })
        .filter((entry): entry is SummaryKeyPoint => entry != null)
    : [];

  if (!summary) {
    return null;
  }

  return {
    summary,
    keyPoints,
  };
}

function normalizeStructuredCandidate(
  value: unknown,
): StructuredVideoSummaryCandidate | null {
  const point = normalizeStructuredVideoSummaryPoint(value);
  if (!point || !value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const reason = (value as { interestingness_reason?: unknown })
    .interestingness_reason;
  return {
    ...point,
    interestingness_reason:
      typeof reason === "string" ? normalizeWhitespace(reason) : "",
  };
}

export function parseCandidateDocument(
  content: string,
): StructuredVideoSummaryCandidate[] | null {
  const parsed = parseJsonPayload(content);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const candidates = (parsed as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) {
    return null;
  }

  return candidates
    .map(normalizeStructuredCandidate)
    .filter(
      (candidate): candidate is StructuredVideoSummaryCandidate =>
        candidate != null,
    );
}

export function parseStructuredSummaryDocument(params: {
  content: string;
  sourceLanguage: string;
}): StructuredVideoSummary | null {
  const parsed = parseJsonPayload(params.content);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  return normalizeStructuredVideoSummary(
    {
      version: 1,
      generated_at: Date.now(),
      source_language: params.sourceLanguage,
      ...record,
    },
    params.sourceLanguage,
  );
}
