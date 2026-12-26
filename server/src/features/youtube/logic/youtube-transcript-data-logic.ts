import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  VideoMediaEntry,
  YoutubeContentEntity,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import { extractPrimaryYoutubeVideoEntry } from "@app/common/features/core/utils/social-media/youtube-media";
import { attemptWrite } from "../../core/utils/attempt";
import { reportYoutubeEnrichmentIssue } from "../utils/enrichment-error-reporting";
import {
  normalizeLanguage,
  getPreferredMediaEntries,
  withYoutubeTranscript,
  buildYoutubeNoSpeechTranscriptSegments,
  mapYoutubeCloudflareTranscript,
  getYoutubeAudioTranscriptionBilling,
} from "../utils/get-transcript-data";
import { readYoutubeCaptions } from "../utils/youtube-captions";
import {
  readYoutubeCoreMetadataForSave,
  readYoutubeVideoMetadata,
} from "../utils/youtube-video-metadata";
import type {
  YoutubeTranscriptDataDeps,
  YoutubeVideoMetadataOptions,
} from "../types";

export class YoutubeTranscriptDataLogic extends Logic<
  YoutubeTranscriptDataDeps,
  Record<string, never>
> {
  constructor(deps: YoutubeTranscriptDataDeps) {
    super({ deps, initialState: {} });
  }

  // Loads the stored transcript (object storage) back into the video entry.
  hydrateStoredYoutubeTranscript<
    T extends Partial<YoutubeVideoLikeContentEntity>,
  >(entity: T): Effect.Effect<T, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!entity.media) return entity;
      const { media } =
        yield* this.deps.storage.contentBodies.hydrateBodiesEffect(
          { media: entity.media },
          { transcripts: true },
        );
      return { ...entity, media };
    });
  }

  getYoutubeMetadataAndTranscriptForSave(params: {
    userId: string | null;
    youtubeId: string;
    contentEntityId: string;
    currentEntity?: Partial<YoutubeVideoLikeContentEntity>;
    language?: string;
  }): Effect.Effect<Partial<YoutubeContentEntity>, unknown> {
    return Effect.gen({ self: this }, function* () {
      // A stored transcript is loaded so it is reused instead of fetched again.
      const currentEntity = yield* this.hydrateStoredYoutubeTranscript(
        params.currentEntity ?? {},
      );
      const readMetadata = readYoutubeCoreMetadataForSave(this.deps, {
        userId: params.userId,
        youtubeId: params.youtubeId,
        contentEntityId: params.contentEntityId,
        currentEntity,
      });
      const readTranscript = this.getYoutubeTranscriptDataOnly({
        userId: params.userId,
        youtubeId: params.youtubeId,
        currentEntity,
        language: params.language,
      }).pipe(
        Effect.catch((error) =>
          Effect.sync((): Partial<YoutubeContentEntity> => {
            this.deps.services.logger.error(
              "Failed to fetch YouTube transcript for save hydration",
              { error },
            );
            reportYoutubeEnrichmentIssue({
              backendSentry: this.deps.services.backendSentry,
              error,
              stage: "fetch-transcript-save-hydration",
              youtubeId: params.youtubeId,
              userId: params.userId,
              extras: {
                language: normalizeLanguage(params.language ?? "en"),
              },
            });
            return {};
          }),
        ),
      );

      const [metadata, transcriptData] = yield* Effect.all(
        [readMetadata, readTranscript],
        { concurrency: "unbounded" },
      );
      const transcript =
        extractPrimaryYoutubeVideoEntry(transcriptData)?.transcript;

      return {
        ...metadata,
        media: transcript
          ? withYoutubeTranscript(
              {
                media:
                  getPreferredMediaEntries(
                    metadata.media,
                    currentEntity.media,
                  ) ?? [],
              },
              transcript,
            )
          : metadata.media,
      };
    });
  }

  getYoutubeMetadataData(
    userId: string | null,
    youtubeId: string,
    currentEntity: Partial<YoutubeVideoLikeContentEntity> = {},
    options: YoutubeVideoMetadataOptions = {},
  ): Effect.Effect<Partial<YoutubeContentEntity>, unknown> {
    return readYoutubeVideoMetadata(this.deps, {
      userId,
      youtubeId,
      currentEntity,
      options,
    });
  }

  getYoutubeTranscriptDataOnly(
    params: Parameters<typeof readYoutubeCaptions>[1],
  ): Effect.Effect<Partial<YoutubeContentEntity>, unknown> {
    return readYoutubeCaptions(this.deps, params);
  }

  /**
   * Transcribes the audio of a video without captions, on the user's request
   * and at their cost. The stream link is short-lived and is not stored.
   * Returns the transcript map, or the no-speech marker when the audio has no
   * speech.
   */
  transcribeYoutubeAudio({
    youtubeId,
    billingUserId,
  }: {
    youtubeId: string;
    billingUserId: string;
  }): Effect.Effect<NonNullable<VideoMediaEntry["transcript"]>, unknown> {
    const unavailable = "YouTube audio is not available on this server";
    return Effect.gen({ self: this }, function* () {
      const audio = yield* (
        this.deps.services.youtubeTranscripts.fetchAudio?.(youtubeId) ??
        Effect.fail(new Error(unavailable))
      );
      const result = yield* attemptWrite(async () =>
        this.deps.transcribeMediaUrlCandidatesWithBilling({
          deps: this.deps,
          transcriptionWorkflow: this.deps.mediaEnrichmentWorkflow,
          urls: [audio.url],
          redactMediaUrlFromTrace: true,
          billing: getYoutubeAudioTranscriptionBilling({
            userId: billingUserId,
            youtubeId,
          }),
          mediaDurationMs:
            audio.durationSeconds == null ? null : audio.durationSeconds * 1000,
          mapResult: mapYoutubeCloudflareTranscript,
        }),
      );

      if (result?.status === "success") {
        return result.mappedResult;
      }
      const providerError =
        result?.status === "empty"
          ? result.transcription.provider_error
          : undefined;
      if (result?.status === "empty" && !providerError) {
        return { en: buildYoutubeNoSpeechTranscriptSegments() };
      }
      return yield* Effect.fail(
        new Error(
          providerError
            ? `Transcription failed: ${providerError.message}`
            : "Transcription returned no result",
        ),
      );
    });
  }
}
