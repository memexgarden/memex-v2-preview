import { Effect, Result } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type {
  TweetYoutubeMediaEntry,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import { hasResolvedTwitterVideoTranscript } from "@app/common/features/core/utils/social-media/twitter-media";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import type {
  BackendLogicProps,
  SharingRuntimeWorkflow,
} from "../../core/handlers/types";
import type { BackendStorageModules } from "../../core/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import type { TwitterContentEnrichmentCollaborators } from "../utils/content-enrichment";
import {
  mapTranscriptSegments,
  mapEmptyTranscriptSegments,
  transcriptHasSpeakerIds,
  transcriptHasSegmentSpeakerIds,
  isMissingAudioProviderError,
  normalizeTranscriptionErrorMessage,
  hasTranscript,
  resolveStoredAudioUrl,
  getTwitterTranscriptSourceCandidates,
  type EnrichedTwitterVideoEntry,
  type TwitterSpeakerContext,
} from "../utils/enrich-tweet-videos-with-transcripts";

const RECENT_TWITTER_MENTION_SOURCE_LIMIT = 3;

type TranscriptionMethod =
  TwitterContentEnrichmentCollaborators["transcribeMediaUrlCandidatesWithBilling"];
type TranscriptionParams = Parameters<TranscriptionMethod>[0];
type TranscriptionResult = Awaited<ReturnType<TranscriptionMethod>>;
type TranscriptCandidateResult =
  | (Omit<
      Extract<TranscriptionResult, { status: "success" }>,
      "mappedResult"
    > & {
      mappedResult: VideoMediaEntry["transcript"];
    })
  | Extract<TranscriptionResult, { status: "empty" }>
  | null;

interface TwitterVideoTranscriptCollaborators {
  saveContent(
    input: Parameters<SharingRuntimeWorkflow["saveContentEntity"]>[0],
  ): ReturnType<SharingRuntimeWorkflow["saveContentEntity"]>;
  transcribeMediaUrlCandidates(
    params: Omit<
      TranscriptionParams,
      "deps" | "mapResult" | "transcriptionWorkflow"
    > & {
      signal: AbortSignal;
      mapResult: typeof mapTranscriptSegments;
    },
  ): Promise<TranscriptCandidateResult>;
  identifySpeakerIds(
    params: Omit<
      Parameters<
        TwitterContentEnrichmentCollaborators["identifyTranscriptSpeakerIds"]
      >[0],
      "deps"
    >,
  ): ReturnType<
    TwitterContentEnrichmentCollaborators["identifyTranscriptSpeakerIds"]
  >;
  reportAsyncEnrichmentIssue: TwitterContentEnrichmentCollaborators["reportAsyncEnrichmentIssue"];
}

type TwitterVideoTranscriptLogicProps = BackendLogicProps<
  "twitter",
  "backendSentry" | "logger"
> & {
  hydrateBodies: BackendStorageModules["contentBodies"]["hydrateBodies"];
};

export type TwitterVideoTranscriptInput = {
  tweetId?: string | null;
  videos: Array<VideoMediaEntry | TweetYoutubeMediaEntry>;
  transcriptSourceUrlsByVideoKey?: Record<string, string>;
  failOnVideoTranscriptError?: boolean;
  failOnYoutubeReferenceError?: boolean;
  speakerContext?: Effect.Effect<TwitterSpeakerContext>;
  billing?: {
    userId: string;
    action: string;
    details?: Record<string, unknown>;
  };
  processingRequestId?: string;
};

type TwitterVideoTranscriptRun = TwitterVideoTranscriptInput & {
  userId: string | null;
  collaborators: TwitterVideoTranscriptCollaborators;
};

export type TwitterVideoTranscriptResult = {
  updated: boolean;
  videos: EnrichedTwitterVideoEntry[];
  /** The video that ended the run. The results before it are paid. */
  failure?: { error: unknown };
};

export class TwitterVideoTranscriptLogic extends Logic<
  TwitterVideoTranscriptLogicProps,
  Record<string, never>
> {
  constructor(deps: TwitterVideoTranscriptLogicProps) {
    super({ deps, initialState: {} });
  }

  /** Goes through the videos in order and stops at the first that fails. */
  enrich(
    params: TwitterVideoTranscriptRun,
  ): Effect.Effect<TwitterVideoTranscriptResult> {
    return Effect.gen({ self: this }, function* () {
      const videos: EnrichedTwitterVideoEntry[] = [...params.videos];
      let updated = false;
      // Progress media keys follow the order of video entries in stored `media`.
      let videoMediaIndex = 0;

      for (const [index, video] of params.videos.entries()) {
        const step: Effect.Effect<EnrichedTwitterVideoEntry | null, unknown> =
          video.type === "youtube"
            ? this.enrichYoutubeReference(params, video)
            : this.enrichVideo(params, video, String(videoMediaIndex++));
        const result = yield* Effect.result(step);
        if (Result.isFailure(result)) {
          return { updated, videos, failure: { error: result.failure } };
        }
        if (result.success) {
          videos[index] = result.success;
          updated = true;
        }
      }

      return { updated, videos };
    });
  }

  /** Gives null for a reference that stays as it is. */
  private enrichYoutubeReference(
    params: TwitterVideoTranscriptRun,
    video: TweetYoutubeMediaEntry,
  ): Effect.Effect<TweetYoutubeMediaEntry | null, unknown> {
    const youtubeUrl = video.original_url?.trim();
    const videoId = youtubeUrl ? extractYoutubeIdFromUrl(youtubeUrl) : null;
    if (!videoId || video.asset_id?.trim()) return Effect.succeed(null);

    return this.createYoutubeReferenceViaSaveFlow({
      saveContent: params.collaborators.saveContent,
      videoId,
    }).pipe(
      Effect.map((reference) => ({ ...video, ...reference })),
      Effect.catch((error) => {
        this.deps.services.logger.error(
          "Failed to fetch transcript for tweet-linked YouTube media via save-content-entity flow",
          { error },
        );
        params.collaborators.reportAsyncEnrichmentIssue({
          backendSentry: this.deps.services.backendSentry,
          error,
          contentType: "twitter",
          stage: "save-youtube-reference",
          userId: params.billing?.userId ?? params.userId,
          extras: { videoId, sourceUrl: youtubeUrl },
        });
        return params.failOnYoutubeReferenceError
          ? Effect.fail(error)
          : Effect.succeed(null);
      }),
    );
  }

  /** Gives null for a video that stays as it is. */
  private enrichVideo(
    params: TwitterVideoTranscriptRun,
    video: VideoMediaEntry,
    mediaKey: string,
  ): Effect.Effect<VideoMediaEntry | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const urls = getTwitterTranscriptSourceCandidates(
        video,
        params.transcriptSourceUrlsByVideoKey,
      );
      const isTranscribed = hasTranscript(video);
      if (isTranscribed) {
        const stored = yield* this.loadStoredTranscript(video);
        const named = yield* this.nameSpeakers(params, stored);
        if (named) return { ...video, transcript: named };
        if (transcriptHasSegmentSpeakerIds(stored)) return null;
      }
      const sourceUrl = urls[0];
      if (!sourceUrl) return null;

      const speakerId = yield* this.isRecentMentionSourceTweet(params);
      // A second payment is only worth a transcript that separates speakers.
      if (isTranscribed && !speakerId) return null;

      return yield* this.transcribe({
        run: params,
        video,
        urls,
        mediaKey,
        speakerId,
      }).pipe(
        Effect.catch((error) => {
          this.deps.services.logger.error(
            "Failed to transcribe tweet video variant",
            { error },
          );
          params.collaborators.reportAsyncEnrichmentIssue({
            backendSentry: this.deps.services.backendSentry,
            error,
            contentType: "twitter",
            stage: "transcribe-video",
            userId: params.billing?.userId ?? params.userId,
            extras: { videoUrl: sourceUrl },
          });
          return params.failOnVideoTranscriptError
            ? Effect.fail(error)
            : Effect.succeed({
                ...video,
                transcript_status: "failed" as const,
                transcript_error: normalizeTranscriptionErrorMessage(error),
              });
        }),
      );
    });
  }

  private transcribe({
    run,
    video,
    urls,
    mediaKey,
    speakerId,
  }: {
    run: TwitterVideoTranscriptRun;
    video: VideoMediaEntry;
    urls: string[];
    mediaKey: string;
    speakerId: boolean;
  }): Effect.Effect<VideoMediaEntry | null, unknown> {
    const { billing, processingRequestId } = run;
    return Effect.gen({ self: this }, function* () {
      const result = yield* attempt((signal) =>
        run.collaborators.transcribeMediaUrlCandidates({
          signal,
          urls,
          ...(speakerId ? { speakerId } : {}),
          mediaDurationMs:
            typeof video.duration === "number"
              ? video.duration * 1000
              : undefined,
          billing: billing
            ? {
                userId: billing.userId,
                action: billing.action,
                details: {
                  ...billing.details,
                  videoUrl: video.original_url,
                  videoThumbnailUrl: video.thumbnail?.original_url,
                },
              }
            : undefined,
          ...(processingRequestId
            ? { transcriptionProgress: { processingRequestId, mediaKey } }
            : {}),
          mapResult: mapTranscriptSegments,
        }),
      );
      const store = (
        transcript: VideoMediaEntry["transcript"],
        usedTranscriptUrl: string | undefined,
        status?: VideoMediaEntry["transcript_status"],
      ): VideoMediaEntry => {
        const storedAudioUrl = resolveStoredAudioUrl({
          existingAudioUrl: video.audio_url,
          usedTranscriptUrl,
        });
        return {
          ...video,
          ...(storedAudioUrl ? { audio_url: storedAudioUrl } : {}),
          transcript,
          ...(status ? { transcript_status: status } : {}),
        };
      };

      if (result?.status === "success") {
        const transcript = result.mappedResult;
        const named = yield* this.nameSpeakers(run, transcript);
        return transcript ? store(named ?? transcript, result.usedUrl) : null;
      }
      const transcription = result?.transcription;
      if (!transcription) return null;

      const transcript = mapEmptyTranscriptSegments(transcription);
      if (isMissingAudioProviderError(transcription)) {
        return store(transcript, urls[0], "unavailable");
      }
      this.deps.services.logger.warn(
        "Tweet video transcription returned no usable transcript content",
        {
          videoUrl: result.usedUrl,
          hasText: Boolean(transcription.text?.trim()),
          segmentCount: transcription.segments?.length ?? 0,
        },
      );
      return store(transcript, urls[0], "empty");
    });
  }

  /** Gives null when no speaker got a name. */
  private nameSpeakers(
    { collaborators, speakerContext }: TwitterVideoTranscriptRun,
    transcript: VideoMediaEntry["transcript"],
  ): Effect.Effect<VideoMediaEntry["transcript"] | null> {
    if (
      !transcript ||
      transcriptHasSpeakerIds(transcript) ||
      !transcriptHasSegmentSpeakerIds(transcript)
    ) {
      return Effect.succeed(null);
    }

    return Effect.gen(function* () {
      const context = speakerContext ? yield* speakerContext : undefined;
      const speakerIds = yield* attempt(
        (signal) =>
          collaborators.identifySpeakerIds({
            signal,
            context: {
              contentType: "twitter",
              title: context?.title,
              text: context?.text,
              authorName: context?.authorName,
              authorHandle: context?.authorHandle,
              mentionedProfiles: context?.mentionedProfiles,
            },
            transcript,
          }),
        // This step reports its own failure. The paid transcript stays.
      ).pipe(Effect.orElseSucceed(() => null));
      return speakerIds
        ? ({ ...transcript, speakerIds } as VideoMediaEntry["transcript"])
        : null;
    });
  }

  private isRecentMentionSourceTweet({
    billing,
    collaborators,
    userId,
    ...params
  }: TwitterVideoTranscriptRun): Effect.Effect<boolean> {
    const tweetId = params.tweetId?.trim();
    if (!tweetId) return Effect.succeed(false);

    return attempt(async () =>
      this.deps.storage.twitter.getRecentTwitterMentionReplyTweetIds(
        RECENT_TWITTER_MENTION_SOURCE_LIMIT,
      ),
    ).pipe(
      Effect.map((sourceIds) => sourceIds.some((id) => id?.trim() === tweetId)),
      Effect.catch((error) =>
        Effect.sync(() => {
          collaborators.reportAsyncEnrichmentIssue({
            backendSentry: this.deps.services.backendSentry,
            error,
            contentType: "twitter",
            stage: "resolve-twitter-mention-source",
            userId: billing?.userId ?? userId,
            extras: { tweetId },
          });
          return false;
        }),
      ),
    );
  }

  private loadStoredTranscript(
    video: VideoMediaEntry,
  ): Effect.Effect<VideoMediaEntry["transcript"], unknown> {
    if (hasResolvedTwitterVideoTranscript(video)) {
      return Effect.succeed(video.transcript);
    }
    return attempt(async () =>
      this.deps.hydrateBodies({ media: [video] }, { transcripts: true }),
    ).pipe(Effect.map(({ media }) => media[0].transcript));
  }

  private createYoutubeReferenceViaSaveFlow({
    saveContent,
    videoId,
  }: {
    saveContent: TwitterVideoTranscriptCollaborators["saveContent"];
    videoId: string;
  }): Effect.Effect<TweetYoutubeMediaEntry, unknown> {
    return Effect.gen(function* () {
      const now = Date.now();
      const id = yield* attempt(() =>
        mapSharedContentIdDeterministic({
          type: "youtube",
          externalId: videoId,
        }),
      );
      const { entity } = yield* attemptWrite(async () =>
        saveContent({
          data: {
            id,
            type: "youtube",
            external_id: videoId,
            created_at: now,
            updated_at: now,
          },
          skipUserLibrary: true,
          skipBilling: true,
          waitForEnrichment: true,
        }),
      );
      const { contentEntityId } = entity as { contentEntityId?: unknown };
      if (typeof contentEntityId !== "string" || !contentEntityId.trim()) {
        return yield* Effect.fail(
          new Error(
            `save-content-entity returned no contentEntityId for youtube video ${videoId}`,
          ),
        );
      }

      return {
        type: "youtube",
        asset_id: contentEntityId,
        original_url: `https://www.youtube.com/watch?v=${videoId}`,
      };
    });
  }
}
