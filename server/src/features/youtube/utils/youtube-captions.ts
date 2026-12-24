import { Effect } from "effect";
import type {
  YoutubeContentEntity,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  getYoutubePrimaryTranscriptMap,
  updatePrimaryYoutubeVideoEntry,
} from "@app/common/features/core/utils/social-media/youtube-media";
import { normalizeLocalizedTranscriptMap } from "@app/common/features/core/utils/content/localized-metadata";
import { readEffect } from "../../core/utils/read-effect";
import { reportYoutubeEnrichmentIssue } from "./enrichment-error-reporting";
import {
  buildYoutubeNoSpeechTranscriptSegments,
  normalizeLanguage,
  toStoredTranscriptSegments,
  withYoutubeTranscript,
} from "./get-transcript-data";
import type { YoutubeCaptionsDeps } from "../types";

export function readYoutubeCaptions(
  deps: YoutubeCaptionsDeps,
  params: {
    userId: string | null;
    youtubeId: string;
    language?: string;
    currentEntity?: Partial<YoutubeVideoLikeContentEntity> | null;
  },
): Effect.Effect<Partial<YoutubeContentEntity>, unknown> {
  return Effect.gen(function* () {
    const normalizedLanguage = normalizeLanguage(params.language ?? "en");
    const currentEntity = params.currentEntity ?? {};
    const transcriptMap = normalizeLocalizedTranscriptMap(
      getYoutubePrimaryTranscriptMap(currentEntity),
      {
        defaultLanguage: normalizedLanguage,
      },
    );
    const shouldFetchTranscript =
      !Array.isArray(transcriptMap[normalizedLanguage]) ||
      transcriptMap[normalizedLanguage].length === 0;

    let transcriptError: unknown = null;
    let hasNoCaptions = false;
    const fetchedTranscript = shouldFetchTranscript
      ? yield* readEffect(() =>
          deps.services.youtubeTranscripts.fetchTranscript(
            params.youtubeId,
            normalizedLanguage,
          ),
        ).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              // The video has no captions: an expected state, which the
              // user can resolve by generating a transcript from the audio.
              if (deps.isMissingCaptionError(error)) {
                hasNoCaptions = true;
                return [];
              }
              deps.services.logger.error("Error fetching transcript", {
                error,
              });
              transcriptError = error;
              reportYoutubeEnrichmentIssue({
                backendSentry: deps.services.backendSentry,
                error,
                stage: "fetch-transcript",
                youtubeId: params.youtubeId,
                userId: params.userId,
                extras: {
                  language: normalizedLanguage,
                },
              });
              return [];
            }),
          ),
        )
      : [];

    const normalizedTranscript = toStoredTranscriptSegments(fetchedTranscript);

    if (shouldFetchTranscript && normalizedTranscript.length > 0) {
      transcriptMap[normalizedLanguage] = normalizedTranscript;
    }

    const hasMetadata = Object.keys(currentEntity).length > 0;
    const hasStoredTranscript = Object.values(transcriptMap).some(
      (segments) => Array.isArray(segments) && segments.length > 0,
    );

    if (shouldFetchTranscript && !hasStoredTranscript && hasNoCaptions) {
      return {
        media: updatePrimaryYoutubeVideoEntry(
          currentEntity,
          (currentVideo) => ({
            type: "video",
            ...currentVideo,
            transcript: {},
            transcript_status: "unavailable",
          }),
        ),
      };
    }

    if (
      shouldFetchTranscript &&
      !hasStoredTranscript &&
      transcriptError == null &&
      hasMetadata
    ) {
      transcriptMap[normalizedLanguage] =
        buildYoutubeNoSpeechTranscriptSegments();
    }

    if (!hasStoredTranscript && !hasMetadata) {
      return yield* Effect.fail(
        transcriptError instanceof Error
          ? transcriptError
          : new Error(
              transcriptError != null
                ? `Error fetching transcript: ${String(transcriptError)}`
                : "No transcript or video metadata returned from providers",
            ),
      );
    }

    if (
      shouldFetchTranscript &&
      !hasStoredTranscript &&
      transcriptError == null
    ) {
      reportYoutubeEnrichmentIssue({
        backendSentry: deps.services.backendSentry,
        error: new Error(
          `No transcript available for youtube video ${params.youtubeId}`,
        ),
        stage: "transcript-unavailable",
        youtubeId: params.youtubeId,
        userId: params.userId,
        extras: {
          language: normalizedLanguage,
          hasMetadata,
        },
      });
    }

    return Object.keys(transcriptMap).length > 0
      ? {
          media: withYoutubeTranscript(currentEntity, transcriptMap),
        }
      : {};
  });
}
