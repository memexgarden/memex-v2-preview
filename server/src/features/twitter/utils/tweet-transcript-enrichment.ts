import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type {
  TweetContentEntity,
  TweetYoutubeMediaEntry,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import type { TwitterVideoTranscriptResult } from "../logic/twitter-video-transcript-logic";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { extractTweetVideoTranscriptSourceMap } from "./parse-tweet-payload";
import { isTwitterDirectVideoHlsPlaylistUrl } from "./transcript-source-urls";
import { resolveUserXApiAccess } from "./user-x-api-access";
import type { TwitterContentEnrichmentCollaborators } from "./content-enrichment";
import type { SaveContentProvider } from "@app/common/features/page-interactions/handlers/types";
import type { MentionedTwitterProfilesResult } from "./tweet-profile-enrichment";

export type TranscriptEligibleTwitterMediaEntry =
  VideoMediaEntry | TweetYoutubeMediaEntry;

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

type TweetTranscriptParams = {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  entityId: string;
  externalId: string | null;
  failOnVideoTranscriptError?: boolean;
  media: TweetContentEntity["media"];
  metadata: Partial<TweetContentEntity>;
  mentionedProfiles: Effect.Effect<MentionedTwitterProfilesResult>;
  billingUserId?: string | null;
  provider?: SaveContentProvider;
  processingRequestId?: string;
};

export function getTranscriptEligibleEntries(
  media: TweetContentEntity["media"],
): TranscriptEligibleTwitterMediaEntry[] {
  return media.filter(
    (entry): entry is TranscriptEligibleTwitterMediaEntry =>
      entry.type === "video" || entry.type === "youtube",
  );
}

function reportTranscriptIssue(
  params: TweetTranscriptParams,
  issue: {
    error: unknown;
    stage: string;
    extras: Record<string, string | null | undefined>;
  },
): void {
  const { deps } = params;
  params.contentEnrichment.reportAsyncEnrichmentIssue({
    backendSentry: deps.services.backendSentry,
    contentType: "twitter",
    userId: params.billingUserId ?? deps.userId,
    entityId: params.entityId,
    ...issue,
  });
}

/** Asks X again for the audio of the videos. */
function refreshTranscriptSources(
  params: TweetTranscriptParams,
  externalId: string,
): Effect.Effect<Record<string, string> | undefined> {
  const { deps } = params;
  return Effect.gen(function* () {
    const access = yield* attempt(async () =>
      resolveUserXApiAccess({
        twitterCredentials: deps.storage.twitterCredentials,
        xOwnKeys: deps.services.xOwnKeys,
        userId: params.billingUserId ?? deps.userId,
      }),
    );
    const tweet = yield* attempt(async () =>
      deps.services.twitter.fetchTweet(
        externalId,
        access.source === "own_keys"
          ? { bearerToken: access.keys.bearerToken }
          : { provider: params.provider },
      ),
    );
    return yield* attemptSync(() =>
      extractTweetVideoTranscriptSourceMap(tweet),
    );
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        deps.services.logger.error(
          "[enrich-content:twitter] Failed to refresh transient Twitter transcript sources",
          { entityId: params.entityId, externalId, error },
        );
        reportTranscriptIssue(params, {
          error,
          stage: "refresh-transcript-sources",
          extras: { externalId },
        });
        return undefined;
      }),
    ),
  );
}

export function enrichTweetTranscripts(
  params: TweetTranscriptParams,
): Effect.Effect<TwitterVideoTranscriptResult, unknown> {
  const { deps, externalId, metadata } = params;
  return Effect.gen(function* () {
    const videos = yield* Effect.forEach(
      getTranscriptEligibleEntries(params.media),
      (video): Effect.Effect<TranscriptEligibleTwitterMediaEntry, unknown> => {
        if (video.type !== "video") return Effect.succeed(video);
        return attempt(async () =>
          deps.twitterWorkflow.resolveBroadcastReplay(video),
        ).pipe(
          Effect.tapError((error) =>
            Effect.sync(() =>
              reportTranscriptIssue(params, {
                error,
                stage: "resolve-broadcast-replay",
                extras: { externalId, videoUrl: video.original_url },
              }),
            ),
          ),
        );
      },
      { concurrency: "unbounded" },
    );

    const transcriptSourceUrlsByVideoKey =
      hasMissingStoredTwitterTranscriptSource(videos) && externalId?.trim()
        ? yield* refreshTranscriptSources(params, externalId)
        : getStoredTwitterTranscriptSourceMap(videos);

    return yield* deps.twitterWorkflow.enrichTweetVideosWithTranscripts({
      deps,
      contentEnrichment: params.contentEnrichment,
      tweetId: externalId,
      videos,
      transcriptSourceUrlsByVideoKey,
      failOnVideoTranscriptError: params.failOnVideoTranscriptError,
      speakerContext: Effect.map(params.mentionedProfiles, ({ profiles }) => ({
        title: metadata.title,
        text: metadata.text,
        authorName: metadata.author_name,
        authorHandle: metadata.author_handle,
        mentionedProfiles: profiles,
      })),
      billing: params.billingUserId
        ? {
            userId: params.billingUserId,
            action: "twitter_initial_transcription",
            details: {
              contentEntityId: params.entityId,
              tweetId: externalId,
            },
          }
        : undefined,
      processingRequestId: params.processingRequestId,
    });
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
