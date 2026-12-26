import { Effect } from "effect";
import type {
  SocialPostMediaEntry,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import type {
  FunctionHandlerDeps,
  LinkedInTranscribeMedia,
} from "../../core/handlers/types";
import { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";
import { attempt } from "../../core/utils/attempt";
import {
  getLinkedInTranscriptSourceCandidates,
  hasResolvedVideoTranscript,
  isMissingAudioProviderError,
  mapEmptyTranscriptSegments,
  mapTranscriptSegments,
} from "./linkedin-post-enrichment-metadata";

type TranscriptRequest = {
  userId: string | null;
  transcribeMedia: LinkedInTranscribeMedia;
};

type LinkedInTranscriptIssue = {
  stage: "transcribe-linkedin-video";
  message: string;
};

/** The billed transcription of one video, or no patch without a result. */
function transcribeLinkedInVideo(params: {
  request: TranscriptRequest;
  entityId: string;
  entry: Extract<SocialPostMediaEntry, { type: "video" }>;
  candidateUrls: string[];
  mediaIndex: number;
  mediaKey: string;
  processingRequestId?: string;
}): Effect.Effect<Partial<VideoMediaEntry> | undefined, unknown> {
  const { entry, mediaIndex, processingRequestId, request } = params;
  return attempt(async (signal) =>
    request.transcribeMedia({
      signal,
      urls: params.candidateUrls,
      mediaDurationMs:
        typeof entry.duration === "number" ? entry.duration * 1000 : undefined,
      billing: request.userId
        ? {
            userId: request.userId,
            action: "linkedin_initial_transcription",
            details: {
              contentEntityId: params.entityId,
              mediaIndex,
              videoUrl: entry.original_url,
              videoThumbnailUrl: entry.thumbnail?.original_url,
            },
          }
        : undefined,
      ...(processingRequestId
        ? {
            transcriptionProgress: {
              processingRequestId,
              mediaKey: params.mediaKey,
            },
          }
        : {}),
      mapResult: mapTranscriptSegments,
    }),
  ).pipe(
    Effect.map((result) => {
      if (result?.status === "success") {
        const transcript = result.mappedResult;
        return transcript
          ? { audio_url: result.usedUrl, transcript }
          : undefined;
      }
      const emptyTranscription = result?.transcription;
      if (!emptyTranscription) return undefined;
      return {
        ...(result.usedUrl ? { audio_url: result.usedUrl } : {}),
        transcript: mapEmptyTranscriptSegments(emptyTranscription),
        transcript_status: isMissingAudioProviderError(emptyTranscription)
          ? "unavailable"
          : "empty",
      } satisfies Partial<VideoMediaEntry>;
    }),
  );
}

export function enrichLinkedInVideoTranscripts(params: {
  backendSentry: FunctionHandlerDeps["services"]["backendSentry"];
  request: TranscriptRequest;
  entityId: string;
  media: SocialPostMediaEntry[];
  processingRequestId?: string;
}): Effect.Effect<{
  media: SocialPostMediaEntry[];
  updated: boolean;
  issues: LinkedInTranscriptIssue[];
}> {
  const { entityId, request } = params;
  let updated = false;
  const issues: LinkedInTranscriptIssue[] = [];

  return Effect.forEach(
    params.media,
    (entry, mediaIndex): Effect.Effect<SocialPostMediaEntry> => {
      if (
        entry.type !== "video" ||
        hasResolvedVideoTranscript(entry) ||
        entry.transcript_status === "empty" ||
        entry.transcript_status === "unavailable"
      ) {
        return Effect.succeed(entry);
      }

      const candidateUrls = getLinkedInTranscriptSourceCandidates(entry);
      if (candidateUrls.length === 0) return Effect.succeed(entry);

      return transcribeLinkedInVideo({
        request,
        entityId,
        entry,
        candidateUrls,
        mediaIndex,
        // Progress media keys follow the order of video entries in stored `media`.
        mediaKey: String(
          params.media
            .slice(0, mediaIndex)
            .filter((item) => item.type === "video").length,
        ),
        processingRequestId: params.processingRequestId,
      }).pipe(
        Effect.map((patch) => {
          if (!patch) return entry;
          updated = true;
          return { ...entry, ...patch };
        }),
        // One video that fails does not lose the paid result of another.
        Effect.catch((error) =>
          Effect.sync(() => {
            reportAsyncEnrichmentIssue({
              backendSentry: params.backendSentry,
              error,
              contentType: "linkedin",
              stage: "transcribe-linkedin-video",
              entityId,
              userId: request.userId,
              extras: {
                mediaIndex,
                candidateUrlCount: candidateUrls.length,
                candidateUrls: candidateUrls.join("\n"),
              },
            });
            issues.push({
              stage: "transcribe-linkedin-video",
              message: `LinkedIn video transcription failed for media ${mediaIndex}`,
            });
            return entry;
          }),
        ),
      );
    },
    { concurrency: "unbounded" },
  ).pipe(Effect.map((media) => ({ media, updated, issues })));
}
