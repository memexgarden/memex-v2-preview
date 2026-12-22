import { clusterTranscript } from "@app/common/features/core/utils/social-media/cluster-transcript";
import type {
  ImageContentEntity,
  MediaEntry,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import type { TranscriptSegment } from "@app/common/features/youtube/types";
import { resolveTranscriptSpeakerName } from "@app/common/features/core/utils/social-media/transcript-speaker-names";
import type { SearchContentLlmReadyMedia } from "@app/common/features/cloud-functions/services/types";
import { COMPACT_SEARCH_SCHEMA_BY_TYPE } from "./compact-search-schema";
import {
  type MaybeContentEntity,
  getEntityRecord,
  dedupeStrings,
  toTrimmedString,
} from "./llm-output-fields";
import type { CanonicalChunkSpec } from "../types";

export const TRANSCRIPT_CHUNK_ROLES = new Set([
  "transcript-segment",
  "video_transcript",
]);

export const IMAGE_DESCRIPTION_CHUNK_ROLES = new Set(["imageDescription"]);

function getVideoMediaEntryForChunk(
  entity: MaybeContentEntity,
  chunk: CanonicalChunkSpec,
): VideoMediaEntry | null {
  const media = Array.isArray(getEntityRecord(entity).media)
    ? (getEntityRecord(entity).media as MediaEntry[])
    : [];
  const mediaIndex =
    typeof chunk.metadata?.media_index === "number" &&
    Number.isFinite(chunk.metadata.media_index)
      ? chunk.metadata.media_index
      : null;
  // These extractors store positions in the full media array.
  if (
    mediaIndex != null &&
    (entity.type === "facebook" ||
      entity.type === "instagram" ||
      entity.type === "linkedin")
  ) {
    const entry = media[mediaIndex];
    return entry?.type === "video" ? entry : null;
  }

  const videoEntries = media.filter(
    (entry): entry is VideoMediaEntry => entry.type === "video",
  );

  return mediaIndex != null
    ? (videoEntries[mediaIndex] ?? null)
    : (videoEntries[0] ?? null);
}

function formatSpeakerTranscriptText(params: {
  text: string;
  speakerName?: string | null;
}): string {
  const speakerName = params.speakerName?.trim();
  return speakerName ? `${speakerName}: ${params.text}` : params.text;
}

function clusterTranscriptBySpeaker(params: {
  transcript: TranscriptSegment[];
  mediaEntry: VideoMediaEntry;
}): string[] {
  const runs: Array<{ speakerId?: string; segments: TranscriptSegment[] }> = [];
  for (const segment of params.transcript) {
    const speakerId = segment.speakerId?.trim() || undefined;
    const currentRun = runs[runs.length - 1];
    if (currentRun && currentRun.speakerId === speakerId) {
      currentRun.segments.push(segment);
      continue;
    }
    runs.push({ speakerId, segments: [segment] });
  }

  return runs.flatMap((run) =>
    clusterTranscript({
      transcript: run.segments,
      minDuration: 25,
      maxDuration: 40,
    }).map((segment) =>
      formatSpeakerTranscriptText({
        text: segment.text,
        speakerName: resolveTranscriptSpeakerName(
          params.mediaEntry.transcript,
          run.speakerId,
        ),
      }),
    ),
  );
}

export function clusterFetchedTranscript(
  transcript: TranscriptSegment[],
): string[] {
  return dedupeStrings(
    clusterTranscript({
      transcript: transcript.map((segment) => ({
        ...segment,
        start: segment.start ?? segment.offset ?? 0,
      })),
      minDuration: 25,
      maxDuration: 40,
    }).map((segment) => segment.text),
  );
}

export function buildTranscriptChunks(params: {
  entity: MaybeContentEntity;
  chunks: CanonicalChunkSpec[];
}): string[] | undefined {
  const chunkTexts = dedupeStrings(
    params.chunks
      .filter((chunk) => TRANSCRIPT_CHUNK_ROLES.has(chunk.chunkRole))
      .map((chunk) => {
        const speakerId =
          typeof chunk.metadata?.speaker_id === "string"
            ? chunk.metadata.speaker_id
            : typeof chunk.metadata?.speaker_id === "number" &&
                Number.isFinite(chunk.metadata.speaker_id)
              ? String(chunk.metadata.speaker_id)
              : null;
        const speakerName = resolveTranscriptSpeakerName(
          getVideoMediaEntryForChunk(params.entity, chunk)?.transcript,
          speakerId,
        );
        return formatSpeakerTranscriptText({
          text: chunk.text,
          speakerName,
        });
      }),
  );

  return chunkTexts.length > 0 ? chunkTexts : undefined;
}

export function buildImageDescription(
  entity: MaybeContentEntity,
  chunks: CanonicalChunkSpec[],
): string | undefined {
  const chunkText = dedupeStrings(
    chunks
      .filter((chunk) => IMAGE_DESCRIPTION_CHUNK_ROLES.has(chunk.chunkRole))
      .map((chunk) => chunk.text),
  ).join("\n\n");

  const directText = dedupeStrings([
    chunkText,
    toTrimmedString(getEntityRecord(entity).image_description),
    toTrimmedString(entity.description),
  ]).join("\n\n");

  return directText || undefined;
}

function buildMediaImageDescription(
  mediaEntry: MediaEntry,
  entity: MaybeContentEntity,
): string | undefined {
  const directDescription =
    "description" in mediaEntry ? toTrimmedString(mediaEntry.description) : "";

  if (directDescription) {
    return directDescription;
  }

  const mediaUrl =
    "original_url" in mediaEntry
      ? toTrimmedString(mediaEntry.original_url)
      : "";
  if (!mediaUrl) {
    return undefined;
  }

  const imageAnalysis = getEntityRecord(entity).image_analysis;
  if (!imageAnalysis || typeof imageAnalysis !== "object") {
    return undefined;
  }

  const analysisEntry =
    (imageAnalysis as Record<string, unknown>)[mediaUrl.toLowerCase()] ??
    (imageAnalysis as Record<string, unknown>)[mediaUrl];

  if (!analysisEntry || typeof analysisEntry !== "object") {
    return undefined;
  }

  return toTrimmedString(
    (analysisEntry as Record<string, unknown>).description,
  );
}

function buildVideoMediaTranscriptChunks(
  mediaEntry: VideoMediaEntry,
  fallbackTranscriptChunks?: string[],
): string[] | undefined {
  if (mediaEntry.transcript && typeof mediaEntry.transcript === "object") {
    for (const transcript of Object.values(mediaEntry.transcript)) {
      if (!Array.isArray(transcript) || transcript.length === 0) {
        continue;
      }

      const transcriptChunks = dedupeStrings(
        clusterTranscriptBySpeaker({
          mediaEntry,
          transcript: transcript.map((segment): TranscriptSegment => ({
            text: segment.text,
            duration: Number(segment.duration) || 0,
            offset: Number(segment.offset) || 0,
            start: Number(segment.offset) || 0,
            ...(segment.speakerId ? { speakerId: segment.speakerId } : {}),
          })),
        }),
      );

      if (transcriptChunks.length > 0) {
        return transcriptChunks;
      }
    }
  }

  return fallbackTranscriptChunks?.length
    ? fallbackTranscriptChunks
    : undefined;
}

export function buildCompactMediaEntries(params: {
  entity: MaybeContentEntity;
  chunks: CanonicalChunkSpec[];
  transcriptChunks?: string[];
}): SearchContentLlmReadyMedia[] | undefined {
  if (!COMPACT_SEARCH_SCHEMA_BY_TYPE[params.entity.type].includeMedia) {
    return undefined;
  }

  const result: SearchContentLlmReadyMedia[] = [];
  const entityRecord = getEntityRecord(params.entity);
  const entityMedia = Array.isArray(entityRecord.media)
    ? (entityRecord.media as MediaEntry[])
    : [];

  if (params.entity.type === "image") {
    const imageDescription = buildImageDescription(
      params.entity,
      params.chunks,
    );
    const originalUrl = toTrimmedString(
      (params.entity as ImageContentEntity).original_url,
    );
    result.push({
      type: "image",
      ...(imageDescription ? { imageDescription } : {}),
      ...(originalUrl ? { assetUrls: [originalUrl] } : {}),
    });
  }

  const hasMultipleVideos =
    entityMedia.filter(
      (entry) => entry.type === "video" || entry.type === "youtube",
    ).length > 1;
  const entityTranscriptChunks = hasMultipleVideos
    ? undefined
    : params.transcriptChunks;

  for (const mediaEntry of entityMedia) {
    if (
      mediaEntry.type === "image" ||
      mediaEntry.type === "avatar" ||
      mediaEntry.type === "banner"
    ) {
      const imageDescription = buildMediaImageDescription(
        mediaEntry,
        params.entity,
      );
      const originalUrl = toTrimmedString(mediaEntry.original_url);
      result.push({
        type: mediaEntry.type,
        ...(imageDescription ? { imageDescription } : {}),
        ...(originalUrl ? { assetUrls: [originalUrl] } : {}),
      });
      continue;
    }

    if (mediaEntry.type === "video") {
      const transcriptChunks = buildVideoMediaTranscriptChunks(
        mediaEntry,
        entityTranscriptChunks,
      );
      if (!transcriptChunks?.length) {
        continue;
      }

      result.push({
        type: mediaEntry.type,
        transcriptChunks,
      });
      continue;
    }

    if (mediaEntry.type === "youtube") {
      if (!entityTranscriptChunks?.length) {
        continue;
      }

      result.push({
        type: mediaEntry.type,
        transcriptChunks: entityTranscriptChunks,
      });
    }
  }

  return result.length > 0 ? result : undefined;
}
