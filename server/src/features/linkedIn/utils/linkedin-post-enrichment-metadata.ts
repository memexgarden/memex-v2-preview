import type {
  LinkedInContentEntity,
  SocialPostMediaEntry,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import type { TranscriptSegment } from "@app/common/features/transcript-display/types";
import { isTranscriptBodyRef } from "@app/common/features/content-bodies/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { RecoverableEnrichContentOutput } from "../../core/utils/deferred-enrichment";

export function toLinkedInMetadata(
  metadata: unknown,
): Partial<LinkedInContentEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<LinkedInContentEntity>;
}

export function buildLinkedInContentOutput(params: {
  rowId: string;
  metadata: Partial<LinkedInContentEntity>;
  updated: boolean;
  message?: string;
  includeEntity?: boolean;
  recoverableError?: RecoverableEnrichContentOutput["recoverableError"];
}): RecoverableEnrichContentOutput {
  return {
    success: true,
    updated: params.updated,
    message: params.message,
    ...(params.recoverableError
      ? { recoverableError: params.recoverableError }
      : {}),
    ...(params.includeEntity
      ? {
          entity: {
            ...params.metadata,
            id: params.rowId,
            type: "linkedin",
          } as LinkedInContentEntity,
        }
      : {}),
  };
}

export function stripStoragePath(
  entry: SocialPostMediaEntry,
): SocialPostMediaEntry {
  if (entry.type !== "image") {
    return entry;
  }

  const { storage_path: _storagePath, ...rest } = entry;
  return rest;
}

function normalizeTranscriptLanguage(language?: string): string {
  const normalized = language?.trim().toLowerCase().replace(/_/g, "-") ?? "";
  const baseLanguage = normalized.split("-")[0];
  return baseLanguage && /^[a-z]{2,3}$/.test(baseLanguage)
    ? baseLanguage
    : "en";
}

export function mapTranscriptSegments(
  transcription: MediaTranscriptionResponse,
): NonNullable<VideoMediaEntry["transcript"]> | null {
  const language = normalizeTranscriptLanguage(
    transcription.transcription_info?.language,
  );
  const segments = (transcription.segments ?? [])
    .map((segment): TranscriptSegment | null => {
      const text = segment.text?.trim();
      if (!text) {
        return null;
      }
      return {
        text,
        offset: segment.start,
        duration: Math.max(0, segment.end - segment.start),
        ...(segment.speakerId ? { speakerId: segment.speakerId } : {}),
      };
    })
    .filter((segment): segment is TranscriptSegment => segment != null);

  if (segments.length > 0) {
    return { [language]: segments };
  }

  const text = transcription.text?.trim();
  if (!text) {
    return null;
  }

  return {
    [language]: [
      {
        text,
        offset: 0,
        duration: Math.max(0, transcription.transcription_info?.duration ?? 0),
      },
    ],
  };
}

export function mapEmptyTranscriptSegments(
  transcription: MediaTranscriptionResponse,
): NonNullable<VideoMediaEntry["transcript"]> {
  const language = normalizeTranscriptLanguage(
    transcription.transcription_info?.language,
  );
  return { [language]: [] };
}

export function isMissingAudioProviderError(
  transcription: MediaTranscriptionResponse | null | undefined,
): boolean {
  return transcription?.provider_error?.code === "MISSING_AUDIO_STREAM";
}

export function hasResolvedVideoTranscript(video: VideoMediaEntry): boolean {
  // A stored transcript lives in object storage behind `transcript_ref`.
  if (
    isTranscriptBodyRef(video.transcript_ref) &&
    video.transcript_ref.languages.length > 0
  ) {
    return true;
  }
  if (!video.transcript || typeof video.transcript !== "object") {
    return false;
  }

  return Object.entries(video.transcript).some(
    ([language, segments]) =>
      language !== "speakerIds" &&
      Array.isArray(segments) &&
      segments.some((segment) => segment.text?.trim()),
  );
}

export function getLinkedInTranscriptSourceCandidates(
  video: VideoMediaEntry,
): string[] {
  return [
    ...new Set(
      [video.audio_url, video.original_url]
        .map((url) => url?.trim())
        .filter((url): url is string => !!url),
    ),
  ];
}

type MediaTranscriptionResponse = Awaited<
  ReturnType<
    FunctionHandlerDeps["services"]["mediaTranscription"]["transcribeMediaUrl"]
  >
>;
