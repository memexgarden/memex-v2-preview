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

export async function analyzeRedditMedia(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: RedditContentEnrichmentCollaborators;
  entityId: string;
  media: NonNullable<RedditContentEntity["media"]>;
  billingUserId?: string | null;
}): Promise<{
  media: NonNullable<RedditContentEntity["media"]>;
  updated: boolean;
  errors: string[];
}> {
  let updated = false;
  const errors: string[] = [];

  const nextMedia = await Promise.all(
    params.media.map(async (item, index) => {
      if (item.type === "image") {
        if (!item.original_url?.trim()) {
          return item;
        }

        const nextItem: ImageMediaEntry = item;

        if (nextItem.description?.trim().length) {
          return nextItem;
        }

        try {
          const sourceUrl = nextItem.original_url;
          if (!sourceUrl) {
            return nextItem;
          }
          const description =
            await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
              {
                sourceUrl,
              },
            );
          if (!description) {
            return nextItem;
          }

          updated = true;
          return {
            ...nextItem,
            description,
          };
        } catch (error) {
          const imageLabel =
            nextItem.asset_id ?? nextItem.original_url ?? String(index);
          errors.push(
            `Failed to enrich Reddit image asset ${imageLabel}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          params.deps.services.logger.error(
            "Failed to enrich Reddit image asset",
            { error },
          );
          params.contentEnrichment.reportAsyncEnrichmentIssue({
            backendSentry: params.deps.services.backendSentry,
            error,
            contentType: "reddit",
            stage: "analyze-image",
            entityId: params.entityId,
            userId: params.billingUserId ?? params.deps.userId,
            extras: {
              assetId: nextItem.asset_id,
            },
          });
          return nextItem;
        }
      }

      let nextItem: VideoMediaEntry = item;

      if (nextItem.thumbnail?.original_url?.trim()) {
        const thumbnail = nextItem.thumbnail;

        if (!thumbnail.description?.trim().length) {
          try {
            const thumbnailSourceUrl = thumbnail.original_url;
            if (!thumbnailSourceUrl) {
              return nextItem;
            }
            const description =
              await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
                {
                  sourceUrl: thumbnailSourceUrl,
                },
              );

            if (description) {
              nextItem = {
                ...nextItem,
                thumbnail: {
                  ...(nextItem.thumbnail ?? thumbnail),
                  type: "image",
                  description,
                },
              };
              updated = true;
            }
          } catch (error) {
            const thumbnailLabel =
              thumbnail.asset_id ?? thumbnail.original_url ?? String(index);
            errors.push(
              `Failed to enrich Reddit image asset ${thumbnailLabel}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
            params.deps.services.logger.error(
              "Failed to enrich Reddit image asset",
              { error },
            );
            params.contentEnrichment.reportAsyncEnrichmentIssue({
              backendSentry: params.deps.services.backendSentry,
              error,
              contentType: "reddit",
              stage: "analyze-image",
              entityId: params.entityId,
              userId: params.billingUserId ?? params.deps.userId,
              extras: {
                assetId: thumbnail.asset_id,
              },
            });
          }
        }
      }

      return nextItem;
    }),
  );

  return {
    media: nextMedia,
    updated,
    errors,
  };
}

export async function enrichRedditTranscripts(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: RedditContentEnrichmentCollaborators;
  entityId: string;
  media: NonNullable<RedditContentEntity["media"]>;
  metadata: Partial<RedditContentEntity>;
  billingUserId?: string | null;
  processingRequestId?: string;
}): Promise<{
  media: NonNullable<RedditContentEntity["media"]>;
  updated: boolean;
  errors: string[];
}> {
  let updated = false;
  const errors: string[] = [];

  const media = await Promise.all(
    params.media.map(async (item, index) => {
      if (
        item.type !== "video" ||
        !item.original_url?.trim() ||
        hasTranscript(item)
      ) {
        return item;
      }

      let nextItem: VideoMediaEntry = item;

      try {
        const audioFileUrl =
          nextItem.audio_url?.trim() ||
          nextItem.audio_file?.original_url?.trim() ||
          (await params.deps.services.reddit.resolveVideoAudioFileUrl(
            nextItem.original_url,
          ));

        if (
          audioFileUrl &&
          (audioFileUrl !== nextItem.audio_url ||
            audioFileUrl !== nextItem.audio_file?.original_url)
        ) {
          nextItem = {
            ...nextItem,
            audio_url: audioFileUrl,
            audio_file: {
              ...nextItem.audio_file,
              original_url: audioFileUrl,
            },
          };
          updated = true;
        }

        const transcriptionSourceUrl =
          getRedditTranscriptSourceUrl(nextItem) ?? nextItem.original_url;
        if (!transcriptionSourceUrl) {
          return nextItem;
        }

        // Progress media keys follow the order of video entries in stored `media`.
        const mediaKey = String(
          params.media.slice(0, index).filter((entry) => entry.type === "video")
            .length,
        );
        const transcriptionResult =
          await params.contentEnrichment.transcribeMediaUrlCandidatesWithBilling(
            {
              deps: params.deps,
              transcriptionWorkflow: params.deps.mediaEnrichmentWorkflow,
              urls: [transcriptionSourceUrl, nextItem.original_url],
              speakerId: true,
              mediaDurationMs:
                typeof nextItem.duration === "number"
                  ? nextItem.duration * 1000
                  : undefined,
              billing: params.billingUserId
                ? {
                    userId: params.billingUserId,
                    action: "reddit_initial_transcription",
                    details: {
                      contentEntityId: params.entityId,
                      videoUrl: nextItem.original_url,
                      audioFileUrl:
                        nextItem.audio_url ?? nextItem.audio_file?.original_url,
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
            },
          );
        const transcript =
          transcriptionResult?.status === "success"
            ? transcriptionResult.mappedResult
            : {};

        if (Object.keys(transcript).length > 0) {
          const speakerIds =
            await params.contentEnrichment.identifyTranscriptSpeakerIds({
              deps: params.deps,
              context: {
                contentType: "reddit",
                title: params.metadata.title,
                text: params.metadata.text,
                authorName: params.metadata.author_name,
                authorHandle: params.metadata.author_handle,
              },
              transcript,
            });
          updated = true;
          return {
            ...nextItem,
            transcript: speakerIds
              ? ({
                  ...transcript,
                  speakerIds,
                } as VideoMediaEntry["transcript"])
              : transcript,
          };
        }

        const emptyTranscription = transcriptionResult?.transcription;
        const responseSummary = summarizeTranscriptionResponse(
          emptyTranscription ?? {},
        );
        const videoLabel =
          nextItem.asset_id ?? nextItem.original_url ?? String(index);
        const providerErrorMessage = responseSummary.providerError?.message;
        const providerErrorSuffix = providerErrorMessage
          ? `: ${providerErrorMessage}`
          : "";

        errors.push(
          `Cloudflare returned no usable Reddit transcript for ${videoLabel}${providerErrorSuffix}`,
        );
        params.deps.services.logger.warn(
          "Cloudflare returned no usable Reddit transcript",
          {
            entityId: params.entityId,
            assetId: nextItem.asset_id,
            videoUrl: nextItem.original_url,
            responseSummary,
          },
        );
        return nextItem;
      } catch (error) {
        errors.push(
          `Failed to transcribe Reddit video ${nextItem.asset_id ?? nextItem.original_url ?? index}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        params.deps.services.logger.error("Failed to transcribe Reddit video", {
          error,
        });
        params.contentEnrichment.reportAsyncEnrichmentIssue({
          backendSentry: params.deps.services.backendSentry,
          error,
          contentType: "reddit",
          stage: "transcribe-video",
          entityId: params.entityId,
          userId: params.billingUserId ?? params.deps.userId,
          extras: {
            videoUrl: nextItem.original_url,
            assetId: nextItem.asset_id,
          },
        });
        return nextItem;
      }
    }),
  );

  return { media, updated, errors };
}
