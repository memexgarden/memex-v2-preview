import type {
  SpeakerIdsMap,
  TweetContentEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import { extractTwitterYoutubeMediaEntries } from "@app/common/features/core/utils/social-media/twitter-media";
import { extractTwitterVideoTranscriptGroups } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import {
  normalizeLocalizedTranscriptMap,
  selectPreferredLocalizedTranscriptValue,
} from "@app/common/features/core/utils/content/localized-metadata";
import { getYoutubePrimaryTranscriptMap } from "@app/common/features/core/utils/social-media/youtube-media";
import type { ProcessTwitterMentionDeps } from "../logic/types";

type YoutubeReferenceDeps = Pick<ProcessTwitterMentionDeps, "storage">;

export type TranscriptSourceBundle = {
  source: "youtube" | "native";
  groups: ReturnType<typeof extractTwitterVideoTranscriptGroups>;
  youtubeContentEntityId?: string;
  youtubeVideoId?: string;
  youtubeVideoTitle?: string;
  youtubeMetadata?: Partial<YoutubeContentEntity> | null;
};

function toFiniteOffset(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return 0;
}

// Transcript replies for a referenced YouTube video read its stored
// transcripts.
async function hydrateYoutubeReferenceTranscripts(params: {
  deps: YoutubeReferenceDeps;
  metadata: unknown;
}): Promise<Partial<YoutubeContentEntity> | null> {
  return params.metadata && typeof params.metadata === "object"
    ? ((await params.deps.storage.contentBodies.hydrateBodies(
        params.metadata as Record<string, unknown>,
        { transcripts: true },
      )) as Partial<YoutubeContentEntity>)
    : null;
}

async function loadYoutubeReferenceEntity(params: {
  deps: YoutubeReferenceDeps;
  contentEntityId: string;
}): Promise<{
  contentEntityId: string;
  externalId: string | null;
  metadata: Partial<YoutubeContentEntity> | null;
} | null> {
  const data = await params.deps.storage.twitterBot.loadYoutubeContentEntity(
    params.contentEntityId,
  );
  if (data?.type !== "youtube" || typeof data.id !== "string") {
    return null;
  }

  return {
    contentEntityId: params.contentEntityId,
    externalId: typeof data.external_id === "string" ? data.external_id : null,
    metadata: await hydrateYoutubeReferenceTranscripts({
      deps: params.deps,
      metadata: data.metadata,
    }),
  };
}

async function loadYoutubeReferenceEntityByExternalId(params: {
  deps: YoutubeReferenceDeps;
  youtubeVideoId: string;
}): Promise<{
  contentEntityId: string;
  externalId: string | null;
  metadata: Partial<YoutubeContentEntity> | null;
} | null> {
  const data = await params.deps.storage.twitterBot.findYoutubeContentEntity(
    params.youtubeVideoId,
  );
  if (data?.type !== "youtube" || typeof data.id !== "string") {
    return null;
  }

  return {
    contentEntityId: data.id,
    externalId: typeof data.external_id === "string" ? data.external_id : null,
    metadata: await hydrateYoutubeReferenceTranscripts({
      deps: params.deps,
      metadata: data.metadata,
    }),
  };
}

function selectYoutubeTranscriptSegments(
  metadata: Partial<YoutubeContentEntity> | null,
): {
  language: string;
  segments: Array<{
    text: string;
    start: number;
    offset: number;
    duration: number;
    speakerId?: string;
  }>;
  speakerIds?: SpeakerIdsMap;
} | null {
  const localizedTranscript = normalizeLocalizedTranscriptMap(
    getYoutubePrimaryTranscriptMap(metadata),
    {
      defaultLanguage: "en",
    },
  );
  const selectedTranscript = selectPreferredLocalizedTranscriptValue(
    localizedTranscript,
    "en",
  );
  if (!selectedTranscript || selectedTranscript.value.length === 0) {
    return null;
  }

  const transcriptSegments = selectedTranscript.value
    .map((segment) => {
      const offset = toFiniteOffset(segment.offset);
      return {
        text: segment.text,
        start: offset,
        offset,
        duration: toFiniteOffset(segment.duration),
        ...(segment.speakerId ? { speakerId: segment.speakerId } : {}),
      };
    })
    .filter((segment) => segment.text.trim().length > 0);
  if (!transcriptSegments.length) {
    return null;
  }

  return {
    language: selectedTranscript.language,
    segments: transcriptSegments,
    ...(localizedTranscript.speakerIds
      ? { speakerIds: localizedTranscript.speakerIds }
      : {}),
  };
}

export async function buildTranscriptSourceBundles(params: {
  deps: YoutubeReferenceDeps;
  enrichedTweetEntity: TweetContentEntity;
  transcriptGroups: ReturnType<typeof extractTwitterVideoTranscriptGroups>;
}): Promise<TranscriptSourceBundle[]> {
  const youtubeBundles: TranscriptSourceBundle[] = [];
  const youtubeEntries = extractTwitterYoutubeMediaEntries(
    params.enrichedTweetEntity.media,
  );

  for (const [index, youtubeEntry] of youtubeEntries.entries()) {
    const referencedYoutubeContentId = youtubeEntry.asset_id?.trim();
    const parsedYoutubeVideoId = extractYoutubeIdFromUrl(
      youtubeEntry.original_url ?? "",
    );
    let youtubeEntity: {
      contentEntityId: string;
      externalId: string | null;
      metadata: Partial<YoutubeContentEntity> | null;
    } | null = null;

    if (referencedYoutubeContentId) {
      youtubeEntity = await loadYoutubeReferenceEntity({
        deps: params.deps,
        contentEntityId: referencedYoutubeContentId,
      });
    }

    if (!youtubeEntity && parsedYoutubeVideoId) {
      youtubeEntity = await loadYoutubeReferenceEntityByExternalId({
        deps: params.deps,
        youtubeVideoId: parsedYoutubeVideoId,
      });
    }

    if (!youtubeEntity) {
      continue;
    }
    const youtubeVideoId = youtubeEntity.externalId ?? parsedYoutubeVideoId;
    const storedYoutubeTitle =
      typeof youtubeEntity.metadata?.title === "string"
        ? youtubeEntity.metadata.title.trim()
        : "";
    if (!storedYoutubeTitle) {
      throw new Error(
        `Missing YouTube title metadata for referenced video ${youtubeVideoId ?? "unknown"}`,
      );
    }
    const youtubeVideoTitle = storedYoutubeTitle;
    const selectedTranscript = selectYoutubeTranscriptSegments(
      youtubeEntity.metadata,
    );

    if (!selectedTranscript) {
      continue;
    }

    youtubeBundles.push({
      source: "youtube",
      groups: [
        {
          language: selectedTranscript.language,
          segments: selectedTranscript.segments,
          videoIndex: index,
          ...(selectedTranscript.speakerIds
            ? { speakerIds: selectedTranscript.speakerIds }
            : {}),
        },
      ],
      youtubeContentEntityId: youtubeEntity.contentEntityId,
      youtubeVideoId,
      youtubeVideoTitle,
      youtubeMetadata: youtubeEntity.metadata,
    });
  }

  return [
    ...youtubeBundles,
    ...(params.transcriptGroups.length > 0
      ? [
          {
            source: "native" as const,
            groups: params.transcriptGroups,
          },
        ]
      : []),
  ];
}
