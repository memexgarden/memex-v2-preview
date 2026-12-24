import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import type {
  VideoMediaEntry,
  YoutubeContentEntity,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  extractPrimaryYoutubeVideoEntry,
  getYoutubePrimarySummaryMap,
  getYoutubePrimaryTranscriptMap,
} from "@app/common/features/core/utils/social-media/youtube-media";
import {
  normalizeLocalizedSummaryMap,
  normalizeLocalizedTranscriptMap,
  selectPreferredLocalizedTranscriptValue,
} from "@app/common/features/core/utils/content/localized-metadata";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { reportYoutubeEnrichmentIssue } from "../utils/enrichment-error-reporting";
import {
  normalizeLanguage,
  getPreferredString,
  getPreferredNumber,
  getPreferredMediaEntries,
  withYoutubeTranscript,
  withYoutubeSummary,
  buildYoutubeNoSpeechTranscriptSegments,
  isYoutubeNoSpeechTranscript,
  buildYoutubeFallbackSummary,
  mapYoutubeCloudflareTranscript,
  toStoredTranscriptSegments,
  normalizeStoredYoutubeEntity,
  getYoutubeAudioTranscriptionBilling,
  getYoutubeVideoDurationMs,
} from "../utils/get-transcript-data";
import { readYoutubeCaptions } from "../utils/youtube-captions";
import { formatYoutubeTranscript } from "../utils/youtube-transcript-format";
import {
  readYoutubeCoreMetadataForSave,
  readYoutubeVideoMetadata,
} from "../utils/youtube-video-metadata";
import type {
  YoutubeTranscriptDataLogicInterface,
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
  hydrateStoredYoutubeTranscriptEffect<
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

  hydrateStoredYoutubeTranscript<
    T extends Partial<YoutubeVideoLikeContentEntity>,
  >(entity: T): Promise<T> {
    return runBoundaryEffect(this.hydrateStoredYoutubeTranscriptEffect(entity));
  }

  private getYoutubeMetadataAndTranscriptForSaveEffect(params: {
    userId: string | null;
    youtubeId: string;
    contentEntityId: string;
    currentEntity?: Partial<YoutubeVideoLikeContentEntity>;
    language?: string;
  }): Effect.Effect<Partial<YoutubeContentEntity>, unknown> {
    return Effect.gen({ self: this }, function* () {
      // A stored transcript is loaded so it is reused instead of fetched again.
      const currentEntity = yield* this.hydrateStoredYoutubeTranscriptEffect(
        params.currentEntity ?? {},
      );
      const readMetadata = readYoutubeCoreMetadataForSave(this.deps, {
        userId: params.userId,
        youtubeId: params.youtubeId,
        contentEntityId: params.contentEntityId,
        currentEntity,
      });
      const readTranscript = this.getYoutubeTranscriptDataOnlyEffect({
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

  getYoutubeMetadataAndTranscriptForSave(
    ...params: Parameters<
      YoutubeTranscriptDataLogicInterface["getYoutubeMetadataAndTranscriptForSave"]
    >
  ): Promise<Partial<YoutubeContentEntity>> {
    return runBoundaryEffect(
      this.getYoutubeMetadataAndTranscriptForSaveEffect(...params),
    );
  }

  getYoutubeMetadataDataEffect(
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

  getYoutubeMetadataData(
    ...params: Parameters<
      YoutubeTranscriptDataLogic["getYoutubeMetadataDataEffect"]
    >
  ): Promise<Partial<YoutubeContentEntity>> {
    return runBoundaryEffect(this.getYoutubeMetadataDataEffect(...params));
  }

  getYoutubeTranscriptDataOnlyEffect(
    params: Parameters<typeof readYoutubeCaptions>[1],
  ): Effect.Effect<Partial<YoutubeContentEntity>, unknown> {
    return readYoutubeCaptions(this.deps, params);
  }

  getYoutubeTranscriptDataOnly(
    params: Parameters<typeof readYoutubeCaptions>[1],
  ): Promise<Partial<YoutubeContentEntity>> {
    return runBoundaryEffect(this.getYoutubeTranscriptDataOnlyEffect(params));
  }

  /**
   * Transcribes the audio of a video without captions, on the user's request
   * and at their cost. The stream link is short-lived and is not stored.
   * Returns the transcript map, or the no-speech marker when the audio has no
   * speech.
   */
  async transcribeYoutubeAudio(params: {
    youtubeId: string;
    billingUserId: string;
  }): Promise<NonNullable<VideoMediaEntry["transcript"]>> {
    const audio = await this.deps.services.youtubeTranscripts.fetchAudio?.(
      params.youtubeId,
    );
    if (!audio) {
      throw new Error("YouTube audio is not available on this server");
    }

    const result = await this.deps.transcribeMediaUrlCandidatesWithBilling({
      deps: this.deps,
      transcriptionWorkflow: this.deps.mediaEnrichmentWorkflow,
      urls: [audio.url],
      redactMediaUrlFromTrace: true,
      billing: getYoutubeAudioTranscriptionBilling({
        userId: params.billingUserId,
        youtubeId: params.youtubeId,
      }),
      mediaDurationMs:
        audio.durationSeconds == null ? null : audio.durationSeconds * 1000,
      mapResult: mapYoutubeCloudflareTranscript,
    });

    if (result?.status === "success") {
      return result.mappedResult;
    }
    if (result?.status === "empty" && !result.transcription.provider_error) {
      return { en: buildYoutubeNoSpeechTranscriptSegments() };
    }
    throw new Error(
      result?.status === "empty" && result.transcription.provider_error
        ? `Transcription failed: ${result.transcription.provider_error.message}`
        : "Transcription returned no result",
    );
  }

  async getYoutubeTranscriptData(
    userId: string | null,
    youtubeId: string,
    language: string = "en",
  ): Promise<YoutubeContentEntity> {
    const normalizedLanguage = normalizeLanguage(language);
    const transcriptRes =
      await this.deps.storage.pageInteractions.getYoutubeTranscriptByExternalId(
        userId ?? "",
        youtubeId,
      );
    const storedEntity = transcriptRes
      ? normalizeStoredYoutubeEntity(
          await this.hydrateStoredYoutubeTranscript(transcriptRes),
          normalizedLanguage,
        )
      : null;
    const transcriptMap = normalizeLocalizedTranscriptMap(
      getYoutubePrimaryTranscriptMap(storedEntity),
      {
        defaultLanguage: normalizedLanguage,
      },
    );
    const summaryMap = normalizeLocalizedSummaryMap(
      getYoutubePrimarySummaryMap(storedEntity),
      {
        defaultLanguage: normalizedLanguage,
      },
    );
    const shouldFetchTranscript = !transcriptMap[normalizedLanguage];

    let transcriptError: unknown = null;
    const transcriptPromise = shouldFetchTranscript
      ? this.deps.services.youtubeTranscripts
          .fetchTranscript(youtubeId, normalizedLanguage)
          .catch((error) => {
            this.deps.services.logger.error("Error fetching transcript", {
              error,
            });
            transcriptError = error;
            reportYoutubeEnrichmentIssue({
              backendSentry: this.deps.services.backendSentry,
              error,
              stage: "fetch-transcript",
              youtubeId,
              userId,
              extras: {
                language: normalizedLanguage,
              },
            });
            return [];
          })
      : Promise.resolve([]);
    const metadataPromise: Promise<Partial<YoutubeContentEntity>> =
      this.getYoutubeMetadataData(userId, youtubeId, storedEntity ?? {}).catch(
        (error) => {
          if (getPreferredString(storedEntity?.title)) {
            return {} as Partial<YoutubeContentEntity>;
          }
          throw error;
        },
      );

    const [fetchedTranscript, metadataData] = await Promise.all([
      transcriptPromise,
      metadataPromise,
    ]);
    const normalizedTranscript = toStoredTranscriptSegments(fetchedTranscript);
    let cloudflareFallbackReturnedProviderError = false;
    let cloudflareFallbackThrew = false;

    if (shouldFetchTranscript && normalizedTranscript.length > 0) {
      transcriptMap[normalizedLanguage] = normalizedTranscript;
    } else if (shouldFetchTranscript) {
      const primaryYoutubeVideo =
        extractPrimaryYoutubeVideoEntry(storedEntity) ??
        extractPrimaryYoutubeVideoEntry(metadataData);

      if (primaryYoutubeVideo?.audio_url?.trim()) {
        try {
          const cloudflareTranscriptResult =
            await this.deps.transcribeMediaUrlCandidatesWithBilling({
              deps: this.deps,
              transcriptionWorkflow: this.deps.mediaEnrichmentWorkflow,
              urls: [primaryYoutubeVideo.audio_url],
              billing: getYoutubeAudioTranscriptionBilling({
                userId,
                youtubeId,
              }),
              mediaDurationMs: getYoutubeVideoDurationMs(primaryYoutubeVideo),
              mapResult: mapYoutubeCloudflareTranscript,
            });

          if (cloudflareTranscriptResult?.status === "success") {
            for (const [languageKey, segments] of Object.entries(
              cloudflareTranscriptResult.mappedResult,
            )) {
              if (Array.isArray(segments) && segments.length > 0) {
                transcriptMap[languageKey] = segments;
              }
            }
          } else if (cloudflareTranscriptResult?.status === "empty") {
            cloudflareFallbackReturnedProviderError = Boolean(
              cloudflareTranscriptResult.transcription.provider_error,
            );
          }
        } catch (error) {
          cloudflareFallbackThrew = true;
          this.deps.services.logger.error(
            "Error fetching transcript from YouTube audio fallback",
            { error },
          );
          if (!(error instanceof SaveInsufficientCreditsError)) {
            reportYoutubeEnrichmentIssue({
              backendSentry: this.deps.services.backendSentry,
              error,
              stage: "fetch-transcript-cloudflare-fallback",
              youtubeId,
              userId,
              extras: {
                language: normalizedLanguage,
              },
            });
          }
        }
      }
    }

    const hasMetadata =
      Object.keys(metadataData).length > 0 || storedEntity != null;
    const hasTranscript = Object.values(transcriptMap).some(
      (segments) => Array.isArray(segments) && segments.length > 0,
    );

    if (
      shouldFetchTranscript &&
      !hasTranscript &&
      transcriptError == null &&
      hasMetadata &&
      !cloudflareFallbackReturnedProviderError &&
      !cloudflareFallbackThrew
    ) {
      transcriptMap[normalizedLanguage] =
        buildYoutubeNoSpeechTranscriptSegments();
    }

    const hasStoredTranscript = Object.values(transcriptMap).some(
      (segments) => Array.isArray(segments) && segments.length > 0,
    );

    if (!hasStoredTranscript && !hasMetadata) {
      if (transcriptError instanceof Error) {
        throw transcriptError;
      }
      throw new Error(
        transcriptError != null
          ? `Error fetching transcript: ${String(transcriptError)}`
          : "No transcript or video metadata returned from providers",
      );
    }

    if (
      shouldFetchTranscript &&
      !hasStoredTranscript &&
      transcriptError == null
    ) {
      reportYoutubeEnrichmentIssue({
        backendSentry: this.deps.services.backendSentry,
        error: new Error(
          `No transcript available for youtube video ${youtubeId}`,
        ),
        stage: "transcript-unavailable",
        youtubeId,
        userId,
        extras: {
          language: normalizedLanguage,
          hasMetadata,
        },
      });
    }

    const now = Date.now();
    const resolvedTitle = getPreferredString(
      metadataData.title,
      storedEntity?.title,
    );
    if (!resolvedTitle) {
      throw new Error(`YouTube metadata missing title for video ${youtubeId}`);
    }
    const resolvedDescription =
      getPreferredString(metadataData.description, storedEntity?.description) ??
      "";
    const fallbackSummary = buildYoutubeFallbackSummary({
      description: resolvedDescription,
      title: resolvedTitle,
    });
    const localizedTranscript = transcriptMap[normalizedLanguage];
    const shouldPersistFallbackSummary =
      !summaryMap[normalizedLanguage] &&
      fallbackSummary != null &&
      (!hasStoredTranscript ||
        (Array.isArray(localizedTranscript) &&
          isYoutubeNoSpeechTranscript(localizedTranscript)));

    if (shouldPersistFallbackSummary) {
      summaryMap[normalizedLanguage] = fallbackSummary;
    }

    const videoData: YoutubeContentEntity = {
      id: storedEntity?.id ?? "",
      type: "youtube",
      external_id: youtubeId,
      title: resolvedTitle,
      description: resolvedDescription,
      media:
        withYoutubeSummary(
          {
            media:
              withYoutubeTranscript(
                {
                  media:
                    getPreferredMediaEntries(
                      metadataData.media,
                      storedEntity?.media,
                    ) ?? [],
                },
                transcriptMap,
              ) ?? [],
          },
          summaryMap,
        ) ?? [],
      published_at:
        getPreferredNumber(
          metadataData.published_at,
          storedEntity?.published_at,
        ) ?? now,
      created_at: getPreferredNumber(storedEntity?.created_at, now) ?? now,
      updated_at: now,
      channel_id: getPreferredString(
        metadataData.channel_id,
        storedEntity?.channel_id,
      ),
      channel_title: getPreferredString(
        metadataData.channel_title,
        storedEntity?.channel_title,
      ),
      channel_avatar_path: getPreferredString(
        metadataData.channel_avatar_path,
        storedEntity?.channel_avatar_path,
      ),
    };

    return videoData;
  }

  async getFormattedYoutubeTranscript(
    userId: string | null,
    youtubeId: string,
    options?: {
      startTime?: number;
      endTime?: number;
      language?: string;
    },
  ): Promise<string | null> {
    const language = options?.language ?? "en";
    const data = await this.getYoutubeTranscriptData(
      userId,
      youtubeId,
      language,
    );

    const transcript = getYoutubePrimaryTranscriptMap(data);
    if (!data || !transcript) {
      return null;
    }

    const transcriptData = selectPreferredLocalizedTranscriptValue(
      normalizeLocalizedTranscriptMap(transcript, {
        defaultLanguage: language,
      }),
      language,
    )?.value;
    if (!transcriptData) {
      return null;
    }

    return formatYoutubeTranscript(transcriptData, options);
  }
}
