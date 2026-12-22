import type {
  FacebookContentEntity,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import { normalizeLocalizedTranscriptMap } from "@app/common/features/core/utils/content/localized-metadata";
import { isTranscriptBodyRef } from "@app/common/features/content-bodies/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { MediaTranscriptionResponse } from "../../media-transcription/types";
import { getFacebookTranscriptSourceUrl } from "./facebook-assets";
import type { FacebookContentEnrichmentCollaborators } from "./content-enrichment";
import { normalizeTranscriptLanguage } from "./facebook-helpers";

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

function getFacebookTranscriptSourceCandidates(
  video: Pick<VideoMediaEntry, "audio_url" | "original_url">,
): string[] {
  return [
    ...new Set(
      [
        getFacebookTranscriptSourceUrl(video),
        video.original_url?.trim(),
      ].filter((url): url is string => !!url),
    ),
  ];
}

export async function enrichFacebookTranscript(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: FacebookContentEnrichmentCollaborators;
  entityId: string;
  media: FacebookContentEntity["media"];
  metadata: Partial<FacebookContentEntity>;
  billingUserId?: string | null;
  processingRequestId?: string;
}): Promise<{
  media: FacebookContentEntity["media"];
  updated: boolean;
  errors: string[];
}> {
  const errors: string[] = [];
  const targetIndex = params.media.findIndex(
    (item) =>
      item.type === "video" &&
      Object.keys(item.transcript ?? {}).length === 0 &&
      !isTranscriptBodyRef(item.transcript_ref) &&
      !!getFacebookTranscriptSourceUrl(item),
  );

  if (targetIndex === -1) {
    return {
      media: params.media,
      updated: false,
      errors,
    };
  }

  const target = params.media[targetIndex] as VideoMediaEntry;
  const transcriptSourceUrl = getFacebookTranscriptSourceUrl(target);
  // Progress media keys follow the order of video entries in stored `media`.
  const mediaKey = String(
    params.media.slice(0, targetIndex).filter((item) => item.type === "video")
      .length,
  );

  try {
    const transcriptionResult =
      await params.contentEnrichment.transcribeMediaUrlCandidatesWithBilling({
        deps: params.deps,
        transcriptionWorkflow: params.deps.mediaEnrichmentWorkflow,
        urls: getFacebookTranscriptSourceCandidates(target),
        speakerId: true,
        mediaDurationMs:
          typeof target.duration === "number"
            ? target.duration * 1000
            : undefined,
        billing: params.billingUserId
          ? {
              userId: params.billingUserId,
              action: "facebook_initial_transcription",
              details: {
                contentEntityId: params.entityId,
                videoUrl: transcriptSourceUrl,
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
      });
    const transcript =
      transcriptionResult?.status === "success"
        ? transcriptionResult.mappedResult
        : {};

    const speakerIds =
      Object.keys(transcript).length > 0
        ? await params.contentEnrichment.identifyTranscriptSpeakerIds({
            deps: params.deps,
            context: {
              contentType: "facebook",
              text: params.metadata.text,
              authorName: params.metadata.author_name,
              authorHandle: params.metadata.author_handle,
            },
            transcript,
          })
        : null;

    if (Object.keys(transcript).length === 0) {
      return {
        media: params.media,
        updated: false,
        errors,
      };
    }

    return {
      media: params.media.map((item, index) =>
        index === targetIndex && item.type === "video"
          ? {
              ...item,
              transcript: speakerIds
                ? ({
                    ...transcript,
                    speakerIds,
                  } as VideoMediaEntry["transcript"])
                : transcript,
            }
          : item,
      ),
      updated: true,
      errors,
    };
  } catch (error) {
    errors.push(
      `Failed to transcribe Facebook video asset ${
        target.thumbnail?.asset_id ?? transcriptSourceUrl ?? "unknown"
      }: ${error instanceof Error ? error.message : String(error)}`,
    );
    params.deps.services.logger.error(
      "Failed to transcribe Facebook media audio",
      { error },
    );
    params.contentEnrichment.reportAsyncEnrichmentIssue({
      backendSentry: params.deps.services.backendSentry,
      error,
      contentType: "facebook",
      stage: "transcribe-video",
      entityId: params.entityId,
      userId: params.billingUserId ?? params.deps.userId,
      extras: {
        videoUrl: transcriptSourceUrl,
      },
    });
    return {
      media: params.media,
      updated: false,
      errors,
    };
  }
}

export function mergeFacebookMedia(params: {
  baseMedia: FacebookContentEntity["media"];
  analyzedMedia: FacebookContentEntity["media"];
  transcriptMedia: FacebookContentEntity["media"];
}): FacebookContentEntity["media"] {
  return params.baseMedia.map((entry, index) => {
    const analyzedEntry = params.analyzedMedia[index] ?? entry;
    const transcriptEntry = params.transcriptMedia[index] ?? entry;

    if (analyzedEntry.type !== "video" || transcriptEntry.type !== "video") {
      return {
        ...transcriptEntry,
        ...analyzedEntry,
      };
    }

    return {
      ...analyzedEntry,
      ...transcriptEntry,
      ...(analyzedEntry.thumbnail || transcriptEntry.thumbnail
        ? {
            thumbnail: {
              type: "image" as const,
              ...(transcriptEntry.thumbnail ?? {}),
              ...(analyzedEntry.thumbnail ?? {}),
            },
          }
        : {}),
    };
  });
}
