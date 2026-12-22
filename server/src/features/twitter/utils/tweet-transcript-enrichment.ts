import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type {
  TweetContentEntity,
  TweetYoutubeMediaEntry,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import { extractTweetVideoTranscriptSourceMap } from "./parse-tweet-payload";
import { isTwitterDirectVideoHlsPlaylistUrl } from "./transcript-source-urls";
import { resolveUserXApiAccess } from "./user-x-api-access";
import type { TwitterContentEnrichmentCollaborators } from "./content-enrichment";
import type { SaveContentProvider } from "@app/common/features/page-interactions/cloud-functions/types";
import type { MentionedTwitterProfilesResult } from "./tweet-profile-enrichment";

export type TranscriptEligibleTwitterMediaEntry =
  VideoMediaEntry | TweetYoutubeMediaEntry;

type TranscriptEnrichmentResult = {
  videos: TranscriptEligibleTwitterMediaEntry[];
  updated: boolean;
};

function getStoredTwitterTranscriptSourceMap(
  videos: TranscriptEligibleTwitterMediaEntry[],
): Record<string, string> | undefined {
  const transcriptSourceMap: Record<string, string> = {};

  for (const video of videos) {
    if (video.type !== "video") {
      continue;
    }

    const key =
      video.thumbnail?.original_url?.trim() ?? video.original_url?.trim();
    const transcriptSourceUrl = video.audio_url?.trim();

    if (
      !key ||
      !transcriptSourceUrl ||
      isTwitterDirectVideoHlsPlaylistUrl(transcriptSourceUrl)
    ) {
      continue;
    }

    transcriptSourceMap[key] = transcriptSourceUrl;
  }

  return Object.keys(transcriptSourceMap).length
    ? transcriptSourceMap
    : undefined;
}

function hasMissingStoredTwitterTranscriptSource(
  videos: TranscriptEligibleTwitterMediaEntry[],
): boolean {
  return videos.some(
    (video) =>
      video.type === "video" &&
      (!video.audio_url?.trim().length ||
        isTwitterDirectVideoHlsPlaylistUrl(video.audio_url)),
  );
}

async function resolveTweetFetchOptions(params: {
  deps: FunctionHandlerDeps;
  billingUserId?: string | null;
  provider?: SaveContentProvider;
}): Promise<{ bearerToken?: string; provider?: SaveContentProvider }> {
  const access = await resolveUserXApiAccess({
    twitterCredentials: params.deps.storage.twitterCredentials,
    xOwnKeys: params.deps.services.xOwnKeys,
    userId: params.billingUserId ?? params.deps.userId,
  });
  return access.source === "own_keys"
    ? { bearerToken: access.keys.bearerToken }
    : { provider: params.provider };
}

export async function enrichTweetTranscripts(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  entityId: string;
  externalId: string | null;
  failOnVideoTranscriptError?: boolean;
  media: TweetContentEntity["media"];
  metadata: Partial<TweetContentEntity>;
  mentionedProfiles: Promise<MentionedTwitterProfilesResult>;
  billingUserId?: string | null;
  provider?: SaveContentProvider;
  processingRequestId?: string;
}): Promise<TranscriptEnrichmentResult> {
  const currentVideos = params.media.filter(
    (entry): entry is TranscriptEligibleTwitterMediaEntry =>
      entry.type === "video" || entry.type === "youtube",
  );
  const resolvedVideos = await Promise.all(
    currentVideos.map(async (video) => {
      if (video.type !== "video") {
        return video;
      }
      try {
        return await params.deps.twitterWorkflow.resolveBroadcastReplay(video);
      } catch (error) {
        params.contentEnrichment.reportAsyncEnrichmentIssue({
          backendSentry: params.deps.services.backendSentry,
          error,
          contentType: "twitter",
          stage: "resolve-broadcast-replay",
          userId: params.billingUserId ?? params.deps.userId,
          entityId: params.entityId,
          extras: {
            externalId: params.externalId,
            videoUrl: video.original_url,
          },
        });
        throw error;
      }
    }),
  );

  let transcriptSourceUrlsByVideoKey =
    getStoredTwitterTranscriptSourceMap(resolvedVideos);

  if (
    hasMissingStoredTwitterTranscriptSource(resolvedVideos) &&
    params.externalId?.trim().length
  ) {
    try {
      transcriptSourceUrlsByVideoKey = extractTweetVideoTranscriptSourceMap(
        await params.deps.services.twitter.fetchTweet(
          params.externalId,
          await resolveTweetFetchOptions(params),
        ),
      );
    } catch (error) {
      params.deps.services.logger.error(
        "[enrich-content:twitter] Failed to refresh transient Twitter transcript sources",
        {
          entityId: params.entityId,
          externalId: params.externalId,
          error,
        },
      );
      params.contentEnrichment.reportAsyncEnrichmentIssue({
        backendSentry: params.deps.services.backendSentry,
        error,
        contentType: "twitter",
        stage: "refresh-transcript-sources",
        userId: params.billingUserId ?? params.deps.userId,
        entityId: params.entityId,
        extras: {
          externalId: params.externalId,
        },
      });
      transcriptSourceUrlsByVideoKey = undefined;
    }
  }

  return params.deps.twitterWorkflow.enrichTweetVideosWithTranscripts({
    deps: params.deps,
    contentEnrichment: params.contentEnrichment,
    tweetId: params.externalId,
    videos: resolvedVideos,
    transcriptSourceUrlsByVideoKey,
    failOnVideoTranscriptError: params.failOnVideoTranscriptError,
    speakerContext: params.mentionedProfiles.then((mentionedProfiles) => ({
      title: params.metadata.title,
      text: params.metadata.text,
      authorName: params.metadata.author_name,
      authorHandle: params.metadata.author_handle,
      mentionedProfiles: mentionedProfiles.profiles,
    })),
    billing: params.billingUserId
      ? {
          userId: params.billingUserId,
          action: "twitter_initial_transcription",
          details: {
            contentEntityId: params.entityId,
            tweetId: params.externalId,
          },
        }
      : undefined,
    processingRequestId: params.processingRequestId,
  });
}

export function mergeTweetMedia(params: {
  baseMedia: TweetContentEntity["media"];
  imageMedia: TweetContentEntity["media"];
  transcriptVideos: TranscriptEligibleTwitterMediaEntry[];
}): TweetContentEntity["media"] {
  let transcriptVideoIndex = 0;

  return params.baseMedia.map((entry, index) => {
    const imageEntry = params.imageMedia[index] ?? entry;

    if (entry.type === "youtube") {
      const transcriptEntry =
        params.transcriptVideos[transcriptVideoIndex] ?? entry;
      transcriptVideoIndex += 1;

      return {
        type: "youtube" as const,
        asset_id:
          transcriptEntry.asset_id ?? imageEntry.asset_id ?? entry.asset_id,
        original_url:
          transcriptEntry.original_url ??
          imageEntry.original_url ??
          entry.original_url,
      };
    }

    if (entry.type !== "video") {
      return imageEntry;
    }

    const transcriptEntry =
      params.transcriptVideos[transcriptVideoIndex] ?? entry;
    transcriptVideoIndex += 1;

    if (imageEntry.type !== "video" || transcriptEntry.type !== "video") {
      return {
        ...imageEntry,
        ...transcriptEntry,
      };
    }

    return {
      ...imageEntry,
      ...transcriptEntry,
      ...(imageEntry.thumbnail || transcriptEntry.thumbnail
        ? {
            thumbnail: {
              type: "image" as const,
              ...(transcriptEntry.thumbnail ?? {}),
              ...(imageEntry.thumbnail ?? {}),
            },
          }
        : {}),
    };
  });
}
