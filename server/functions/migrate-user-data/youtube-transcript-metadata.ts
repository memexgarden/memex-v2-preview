import type { FirestoreClientLike } from "./firestore-client.ts";
import { YOUTUBE_SHARED_TRANSCRIPT_COLLECTION_NAMES } from "./migration-constants.ts";
import { addWarningToState } from "./migration-state.ts";
import type { MigrationState } from "./types.ts";

type LocalizedTranscriptSegment = {
  text: string;
  offset: string | number;
  duration: number;
};

function normalizeLanguageKeyForMetadata(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function normalizeTranscriptSegmentsForMetadata(
  value: unknown,
): LocalizedTranscriptSegment[] | null {
  if (typeof value === "string" && value.trim().length > 0) {
    return [{ text: value, offset: 0, duration: 0 }];
  }

  if (!Array.isArray(value)) {
    return null;
  }

  const out: LocalizedTranscriptSegment[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const segment = item as Record<string, unknown>;
    if (typeof segment.text !== "string" || segment.text.trim().length === 0) {
      continue;
    }
    const offset = toFiniteNumber(segment.offset ?? segment.start) ?? 0;
    const duration = toFiniteNumber(segment.duration) ?? 0;
    out.push({
      text: segment.text,
      offset,
      duration,
    });
  }

  return out.length > 0 ? out : null;
}

function extractTranscriptSegmentsForMetadata(
  value: unknown,
): LocalizedTranscriptSegment[] | null {
  const direct = normalizeTranscriptSegmentsForMetadata(value);
  if (direct) {
    return direct;
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  return normalizeTranscriptSegmentsForMetadata(
    record.transcript ?? record.segments,
  );
}

function normalizeLocalizedTranscriptMapForMetadata(
  value: unknown,
  defaultLanguage = "en",
): Record<string, LocalizedTranscriptSegment[]> {
  const normalizedDefaultLanguage =
    normalizeLanguageKeyForMetadata(defaultLanguage) ?? "en";
  const scalarTranscript = normalizeTranscriptSegmentsForMetadata(value);
  if (scalarTranscript) {
    return { [normalizedDefaultLanguage]: scalarTranscript };
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  const out: Record<string, LocalizedTranscriptSegment[]> = {};
  for (const [language, raw] of Object.entries(
    value as Record<string, unknown>,
  )) {
    const normalizedLanguage = normalizeLanguageKeyForMetadata(language);
    if (!normalizedLanguage) {
      continue;
    }
    const segments = extractTranscriptSegmentsForMetadata(raw);
    if (!segments) {
      continue;
    }
    out[normalizedLanguage] = segments;
  }
  return out;
}

function normalizeLocalizedSummaryMapForMetadata(
  value: unknown,
  defaultLanguage = "en",
): Record<string, string> {
  const normalizedDefaultLanguage =
    normalizeLanguageKeyForMetadata(defaultLanguage) ?? "en";
  if (typeof value === "string") {
    return value.trim().length > 0
      ? { [normalizedDefaultLanguage]: value }
      : {};
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  const out: Record<string, string> = {};
  for (const [language, raw] of Object.entries(
    value as Record<string, unknown>,
  )) {
    const normalizedLanguage = normalizeLanguageKeyForMetadata(language);
    if (
      !normalizedLanguage ||
      typeof raw !== "string" ||
      raw.trim().length === 0
    ) {
      continue;
    }
    out[normalizedLanguage] = raw;
  }
  return out;
}

export async function mergeYoutubeSharedTranscripts(input: {
  firestore: FirestoreClientLike;
  state: MigrationState;
  legacyId: string;
  mergedMetadata: Record<string, unknown>;
}): Promise<void> {
  const { firestore, state, legacyId, mergedMetadata } = input;
  const transcriptByLanguage = normalizeLocalizedTranscriptMapForMetadata(
    mergedMetadata.transcript,
    "en",
  );
  const summaryByLanguage = normalizeLocalizedSummaryMapForMetadata(
    mergedMetadata.summary,
    "en",
  );
  const languageDocsNested = await Promise.all(
    YOUTUBE_SHARED_TRANSCRIPT_COLLECTION_NAMES.map((collectionName) =>
      firestore.listCollectionDocs(
        `sharedData/transcripts/${collectionName}/${legacyId}/languages`,
      ),
    ),
  );
  const languageDocs = languageDocsNested.flat();
  for (const languageDoc of languageDocs) {
    const languageData = languageDoc.data ?? {};
    const languageKey = normalizeLanguageKeyForMetadata(
      languageDoc.id ??
        languageData.language ??
        languageData.languageCode ??
        languageData.language_code,
    );
    if (!languageKey) {
      addWarningToState(state, {
        code: "YOUTUBE_SHAREDDATA_LANGUAGE_INVALID",
        message:
          "Skipping sharedData YouTube language doc with invalid language key.",
        details: {
          externalId: legacyId,
          path: languageDoc.path,
        },
      });
      continue;
    }

    const transcriptSegments = extractTranscriptSegmentsForMetadata(
      languageData.transcript ??
        languageData.transcriptJson ??
        languageData.transcript_json ??
        languageData.segments,
    );
    const summary =
      typeof languageData.summary === "string"
        ? languageData.summary
        : typeof languageData.summaryText === "string"
          ? languageData.summaryText
          : typeof languageData.summary_text === "string"
            ? languageData.summary_text
            : null;

    let mergedAny = false;
    if (transcriptSegments) {
      transcriptByLanguage[languageKey] = transcriptSegments;
      mergedAny = true;
    }
    if (summary && summary.trim().length > 0) {
      summaryByLanguage[languageKey] = summary;
      mergedAny = true;
    }
    if (!mergedAny) {
      addWarningToState(state, {
        code: "YOUTUBE_SHAREDDATA_LANGUAGE_MALFORMED",
        message:
          "Skipping sharedData YouTube language doc because transcript and summary are missing or malformed.",
        details: {
          externalId: legacyId,
          language: languageKey,
          path: languageDoc.path,
        },
      });
    }
  }

  mergedMetadata.transcript = transcriptByLanguage;
  mergedMetadata.summary = summaryByLanguage;
}
