import type { StructuredVideoChapters } from "@app/common/features/page-interactions/types";
import {
  normalizeStructuredVideoChapter,
  normalizeStructuredVideoChapters,
} from "@app/common/features/page-interactions/utils/video-summary-data";
import { jsonrepair } from "jsonrepair";
import type { StructuredVideoChapterCandidate } from "./twitter-bot-chapter-reply-helpers";
import { normalizeWhitespace } from "./chapter-transcript-windows";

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

function normalizeChapterCandidate(
  value: unknown,
): StructuredVideoChapterCandidate | null {
  const chapter = normalizeStructuredVideoChapter(value);
  if (!chapter || !value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const boundaryReason = (value as { boundary_reason?: unknown })
    .boundary_reason;
  return {
    ...chapter,
    boundary_reason:
      typeof boundaryReason === "string"
        ? normalizeWhitespace(boundaryReason)
        : "",
  };
}

export function parseChapterCandidateDocument(
  content: string,
): StructuredVideoChapterCandidate[] | null {
  const parsed = parseJsonPayload(content);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const candidates = (parsed as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) {
    return null;
  }

  return candidates
    .map(normalizeChapterCandidate)
    .filter(
      (candidate): candidate is StructuredVideoChapterCandidate =>
        candidate != null,
    );
}

export function parseStructuredChaptersDocument(params: {
  content: string;
  outputLanguage: string;
  sourceLanguage: string;
}): StructuredVideoChapters | null {
  const parsed = parseJsonPayload(params.content);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  return normalizeStructuredVideoChapters(
    {
      version: 1,
      generated_at: Date.now(),
      language: params.outputLanguage,
      source_language: params.sourceLanguage,
      ...(parsed as Record<string, unknown>),
    },
    params.outputLanguage,
    params.sourceLanguage,
  );
}
