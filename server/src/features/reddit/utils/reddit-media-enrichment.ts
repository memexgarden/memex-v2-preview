import { Effect } from "effect";
import type {
  ImageMediaEntry,
  RedditContentEntity,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import { getRedditTranscriptSourceUrl } from "@app/common/features/core/utils/social-media/reddit-media";
import { normalizeLocalizedTranscriptMap } from "@app/common/features/core/utils/content/localized-metadata";
import { transcriptRefHasSegments } from "@app/common/features/content-bodies/types";
import type { MediaTranscriptionResponse } from "../../media-transcription/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import type { RedditContentEnrichmentCollaborators } from "./content-enrichment";

function normalizeTranscriptLanguage(language?: string): string {
  const normalized = language?.trim().toLowerCase() ?? "";
  if (!normalized) {
    return "en";
  }
  if (normalized === "english") {
    return "en";
  }
  return normalized;
}

function mapTranscript(
  transcription: MediaTranscriptionResponse,
): Record<string, { text: string; offset: number; duration: number }[]> {
  const language = normalizeTranscriptLanguage(
    transcription.transcription_info?.language,
  );
  const segments =
    transcription.segments
      ?.map((segment) => ({
        text: segment.text,
        offset: segment.start,
        duration: Math.max(0, segment.end - segment.start),
        ...(segment.speakerId ? { speakerId: segment.speakerId } : {}),
      }))
      .filter((segment) => segment.text.trim().length > 0) ?? [];

  if (segments.length > 0) {
    return { [language]: segments };
  }

  const text = transcription.text?.trim();
  if (!text) {
    return {};
  }

  return {
    [language]: [
      {
        text,
        offset: 0,
        duration: 0,
      },
    ],
  };
}

function summarizeTranscriptionResponse(
  transcription: MediaTranscriptionResponse,
): {
  language: string | null;
  rawSegmentCount: number;
  nonEmptySegmentCount: number;
  hasText: boolean;
  textLength: number;
  possibleMissingAudioStream: boolean;
  providerError: {
    message: string;
    code: string | null;
    status: number | null;
  } | null;
} {
  const text = transcription.text?.trim() ?? "";
  const rawSegmentCount = transcription.segments?.length ?? 0;
  const nonEmptySegmentCount =
    transcription.segments?.filter((segment) => segment.text.trim().length > 0)
      .length ?? 0;
  const providerErrorMessage =
    transcription.provider_error?.message?.trim() ?? "";
  const providerError =
    providerErrorMessage.length > 0
      ? {
          message: providerErrorMessage,
          code: transcription.provider_error?.code?.trim() || null,
          status:
            typeof transcription.provider_error?.status === "number"
              ? transcription.provider_error.status
              : null,
        }
      : null;

  return {
    language: transcription.transcription_info?.language?.trim() || null,
    rawSegmentCount,
    nonEmptySegmentCount,
    hasText: text.length > 0,
    textLength: text.length,
    possibleMissingAudioStream:
      providerError?.code === "MISSING_AUDIO_STREAM" ||
      (text.length === 0 && rawSegmentCount === 0),
    providerError,
  };
}

function hasTranscript(
  entry: Pick<VideoMediaEntry, "transcript" | "transcript_ref">,
): boolean {
  // A transcript in object storage is only referenced from metadata.
  if (transcriptRefHasSegments(entry.transcript_ref)) {
    return true;
  }
  const transcript = entry.transcript;
  if (!transcript) {
    return false;
  }

  return Object.values(transcript).some(
    (segments) => Array.isArray(segments) && segments.length > 0,
  );
}

export function hasMissingRedditImageDescriptions(
  media: NonNullable<RedditContentEntity["media"]>,
): boolean {
  return media.some(
    (entry) =>
      (entry.type === "image" &&
        !!entry.original_url &&
        !(entry.description?.trim().length ?? 0)) ||
      (entry.type === "video" &&
        !!entry.thumbnail?.original_url &&
        !(entry.thumbnail.description?.trim().length ?? 0)),
  );
}

export function hasMissingRedditVideoTranscripts(
  media: NonNullable<RedditContentEntity["media"]>,
): boolean {
  return media.some(
    (entry) =>
      entry.type === "video" &&
      !!getRedditTranscriptSourceUrl(entry) &&
      !hasTranscript(entry),
  );
}

type RedditMedia = NonNullable<RedditContentEntity["media"]>;

type RedditMediaResult = {
  media: RedditMedia;
  updated: boolean;
  errors: string[];
};

type RedditMediaParams = {
  deps: FunctionHandlerDeps;
  contentEnrichment: RedditContentEnrichmentCollaborators;
  entityId: string;
  media: RedditMedia;
  billingUserId?: string | null;
};

export function analyzeRedditMedia(
  params: RedditMediaParams,
): Effect.Effect<RedditMediaResult> {
  const { deps, contentEnrichment } = params;
  return Effect.gen(function* () {
    let updated = false;
    const errors: string[] = [];
    const describe = (
      image: ImageMediaEntry,
      index: number,
    ): Effect.Effect<string | undefined> => {
      const sourceUrl = image.original_url;
      if (!sourceUrl?.trim() || image.description?.trim().length) {
        return Effect.succeed(undefined);
      }
      return attempt(async (signal) =>
        deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
          { sourceUrl },
          { signal },
        ),
      ).pipe(
        Effect.map((description) => {
          if (description) updated = true;
          return description || undefined;
        }),
        // One image that fails does not lose the paid result of another.
        Effect.catch((error) =>
          Effect.sync(() => {
            const label = image.asset_id ?? sourceUrl ?? String(index);
            errors.push(
              `Failed to enrich Reddit image asset ${label}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
            deps.services.logger.error("Failed to enrich Reddit image asset", {
              error,
            });
            contentEnrichment.reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType: "reddit",
              stage: "analyze-image",
              entityId: params.entityId,
              userId: params.billingUserId ?? deps.userId,
              extras: { assetId: image.asset_id },
            });
            return undefined;
          }),
        ),
      );
    };

    const media = yield* Effect.forEach(
      params.media,
      (item, index): Effect.Effect<RedditMedia[number]> => {
        if (item.type === "image") {
          return Effect.map(describe(item, index), (description) =>
            description ? { ...item, description } : item,
          );
        }
        const { thumbnail } = item;
        if (!thumbnail) return Effect.succeed(item);
        return Effect.map(describe(thumbnail, index), (description) =>
          description
            ? {
                ...item,
                thumbnail: {
                  ...thumbnail,
                  type: "image" as const,
                  description,
                },
              }
            : item,
        );
      },
      { concurrency: "unbounded" },
    );
    return { media, updated, errors };
  });
}

export function enrichRedditTranscripts(
  params: RedditMediaParams & {
    metadata: Partial<RedditContentEntity>;
    processingRequestId?: string;
  },
): Effect.Effect<RedditMediaResult> {
  const { deps } = params;
  return Effect.gen(function* () {
    let updated = false;
    const errors: string[] = [];

    const enrichItem = (
      item: RedditMedia[number],
      index: number,
    ): Effect.Effect<RedditMedia[number]> => {
      const originalUrl = item.original_url;
      if (
        item.type !== "video" ||
        !originalUrl?.trim() ||
        hasTranscript(item)
      ) {
        return Effect.succeed(item);
      }

      return Effect.gen(function* () {
        const audioFileUrl =
          item.audio_url?.trim() ||
          item.audio_file?.original_url?.trim() ||
          (yield* attempt(async () =>
            deps.services.reddit.resolveVideoAudioFileUrl(originalUrl),
          ));
        const hasNewAudio =
          audioFileUrl &&
          (audioFileUrl !== item.audio_url ||
            audioFileUrl !== item.audio_file?.original_url);
        if (hasNewAudio) updated = true;
        const video: VideoMediaEntry = hasNewAudio
          ? {
              ...item,
              audio_url: audioFileUrl,
              audio_file: { ...item.audio_file, original_url: audioFileUrl },
            }
          : item;

        return yield* transcribeRedditVideo({
          ...params,
          video,
          originalUrl,
          index,
        }).pipe(
          Effect.map((result) => {
            if ("error" in result) {
              errors.push(result.error);
              return video;
            }
            updated = true;
            return { ...video, transcript: result.transcript };
          }),
          Effect.catch((error) =>
            Effect.sync(() => {
              reportFailure(video, index, error);
              return video;
            }),
          ),
        );
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            reportFailure(item, index, error);
            return item;
          }),
        ),
      );
    };

    const reportFailure = (
      video: VideoMediaEntry,
      index: number,
      error: unknown,
    ) => {
      errors.push(
        `Failed to transcribe Reddit video ${video.asset_id ?? video.original_url ?? index}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      deps.services.logger.error("Failed to transcribe Reddit video", {
        error,
      });
      params.contentEnrichment.reportAsyncEnrichmentIssue({
        backendSentry: deps.services.backendSentry,
        error,
        contentType: "reddit",
        stage: "transcribe-video",
        entityId: params.entityId,
        userId: params.billingUserId ?? deps.userId,
        extras: { videoUrl: video.original_url, assetId: video.asset_id },
      });
    };

    const media = yield* Effect.forEach(params.media, enrichItem, {
      concurrency: "unbounded",
    });
    return { media, updated, errors };
  });
}

function transcribeRedditVideo({
  deps,
  contentEnrichment,
  video,
  originalUrl,
  index,
  ...params
}: Parameters<typeof enrichRedditTranscripts>[0] & {
  video: VideoMediaEntry;
  originalUrl: string;
  index: number;
}): Effect.Effect<
  { transcript: VideoMediaEntry["transcript"] } | { error: string },
  unknown
> {
  return Effect.gen(function* () {
    // Progress media keys follow the order of video entries in stored `media`.
    const mediaKey = String(
      params.media.slice(0, index).filter((entry) => entry.type === "video")
        .length,
    );
    const result = yield* attempt(async (signal) =>
      contentEnrichment.transcribeMediaUrlCandidatesWithBilling({
        deps,
        signal,
        transcriptionWorkflow: deps.mediaEnrichmentWorkflow,
        urls: [getRedditTranscriptSourceUrl(video) ?? originalUrl, originalUrl],
        speakerId: true,
        mediaDurationMs:
          typeof video.duration === "number"
            ? video.duration * 1000
            : undefined,
        billing: params.billingUserId
          ? {
              userId: params.billingUserId,
              action: "reddit_initial_transcription",
              details: {
                contentEntityId: params.entityId,
                videoUrl: originalUrl,
                audioFileUrl: video.audio_url ?? video.audio_file?.original_url,
              },
            }
          : undefined,
        ...(params.processingRequestId
          ? {
              transcriptionProgress: {
                processingRequestId: params.processingRequestId,
                mediaKey,
              },
            }
          : {}),
        mapResult: (transcription) =>
          normalizeLocalizedTranscriptMap(mapTranscript(transcription), {
            defaultLanguage: "en",
          }),
      }),
    );
    const transcript = result?.status === "success" ? result.mappedResult : {};

    if (Object.keys(transcript).length === 0) {
      const responseSummary = summarizeTranscriptionResponse(
        result?.transcription ?? {},
      );
      const providerMessage = responseSummary.providerError?.message;
      deps.services.logger.warn(
        "Cloudflare returned no usable Reddit transcript",
        {
          entityId: params.entityId,
          assetId: video.asset_id,
          videoUrl: originalUrl,
          responseSummary,
        },
      );
      return {
        error: `Cloudflare returned no usable Reddit transcript for ${
          video.asset_id ?? originalUrl
        }${providerMessage ? `: ${providerMessage}` : ""}`,
      };
    }

    const speakerIds = yield* attempt(
      async (signal) =>
        contentEnrichment.identifyTranscriptSpeakerIds({
          deps,
          signal,
          context: {
            contentType: "reddit",
            title: params.metadata.title,
            text: params.metadata.text,
            authorName: params.metadata.author_name,
            authorHandle: params.metadata.author_handle,
          },
          transcript,
        }),
      // This step reports its own failure. The paid transcript stays.
    ).pipe(Effect.orElseSucceed(() => null));
    return {
      transcript: speakerIds
        ? ({ ...transcript, speakerIds } as VideoMediaEntry["transcript"])
        : transcript,
    };
  });
}
