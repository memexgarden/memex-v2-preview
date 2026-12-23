import type {
  StructuredVideoChapters,
  StructuredVideoSummary,
  TweetContentEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  selectStructuredVideoChaptersData,
  selectPreferredStructuredVideoSummaryData,
  withStructuredVideoChapterData,
  withStructuredVideoSummaryData,
} from "@app/common/features/core/utils/content/video-summary-data";
import { extractTwitterVideoTranscriptGroups } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import {
  getYoutubeStructuredChaptersData,
  getYoutubePreferredStructuredSummaryData,
  updatePrimaryYoutubeVideoEntry,
} from "@app/common/features/core/utils/social-media/youtube-media";
import type { ProcessTwitterMentionDeps } from "../logic/types";
import type { TranscriptSourceBundle } from "./twitter-mention-transcript-sources";

type VideoDataStorageDeps = Pick<ProcessTwitterMentionDeps, "storage">;

function selectNativeVideoEntry(params: {
  media: TweetContentEntity["media"];
  videoIndex: number;
}) {
  let currentVideoIndex = 0;

  for (const entry of params.media) {
    if (entry.type !== "video") {
      continue;
    }

    if (currentVideoIndex === params.videoIndex) {
      return entry;
    }

    currentVideoIndex += 1;
  }

  return null;
}

function withNativeVideoStructuredSummaryData(params: {
  media: TweetContentEntity["media"];
  videoIndex: number;
  language: string;
  summaryData: StructuredVideoSummary;
}): TweetContentEntity["media"] {
  let currentVideoIndex = 0;

  return params.media.map((entry) => {
    if (entry.type !== "video") {
      return entry;
    }

    if (currentVideoIndex !== params.videoIndex) {
      currentVideoIndex += 1;
      return entry;
    }

    currentVideoIndex += 1;
    return {
      ...entry,
      summary_data: withStructuredVideoSummaryData(
        entry.summary_data,
        params.language,
        params.summaryData,
      ),
    };
  });
}

function withNativeVideoStructuredChapterData(params: {
  media: TweetContentEntity["media"];
  videoIndex: number;
  language: string;
  chapterData: StructuredVideoChapters;
}): TweetContentEntity["media"] {
  let currentVideoIndex = 0;

  return params.media.map((entry) => {
    if (entry.type !== "video") {
      return entry;
    }

    if (currentVideoIndex !== params.videoIndex) {
      currentVideoIndex += 1;
      return entry;
    }

    currentVideoIndex += 1;
    return {
      ...entry,
      chapter_data: withStructuredVideoChapterData(
        entry.chapter_data,
        params.language,
        params.chapterData,
      ),
    };
  });
}

export function selectNativeStructuredSummaryData(params: {
  entity: TweetContentEntity;
  group: ReturnType<typeof extractTwitterVideoTranscriptGroups>[number];
}): StructuredVideoSummary | null {
  const video = selectNativeVideoEntry({
    media: params.entity.media,
    videoIndex: params.group.videoIndex,
  });
  const selectedSummaryData = selectPreferredStructuredVideoSummaryData(
    video?.summary_data,
    params.group.language,
  );

  return selectedSummaryData?.value ?? null;
}

export function selectNativeStructuredChapterData(params: {
  entity: TweetContentEntity;
  group: ReturnType<typeof extractTwitterVideoTranscriptGroups>[number];
  language: string;
}): StructuredVideoChapters | null {
  const video = selectNativeVideoEntry({
    media: params.entity.media,
    videoIndex: params.group.videoIndex,
  });
  const selectedChapterData = selectStructuredVideoChaptersData(
    video?.chapter_data,
    params.language,
  );

  return selectedChapterData?.value ?? null;
}

export async function persistNativeStructuredSummaryData(params: {
  deps: VideoDataStorageDeps;
  contentEntityId: string;
  entity: TweetContentEntity;
  group: ReturnType<typeof extractTwitterVideoTranscriptGroups>[number];
  summaryData: StructuredVideoSummary;
}): Promise<TweetContentEntity> {
  const media = withNativeVideoStructuredSummaryData({
    media: params.entity.media,
    videoIndex: params.group.videoIndex,
    language: params.group.language,
    summaryData: params.summaryData,
  });

  await params.deps.storage.pageInteractions.patchContentEntityMetadata({
    contentEntityId: params.contentEntityId,
    patch: { media },
  });

  return {
    ...params.entity,
    media,
  };
}

export async function persistNativeStructuredChapterData(params: {
  deps: VideoDataStorageDeps;
  contentEntityId: string;
  entity: TweetContentEntity;
  group: ReturnType<typeof extractTwitterVideoTranscriptGroups>[number];
  language: string;
  chapterData: StructuredVideoChapters;
}): Promise<TweetContentEntity> {
  const media = withNativeVideoStructuredChapterData({
    media: params.entity.media,
    videoIndex: params.group.videoIndex,
    language: params.language,
    chapterData: params.chapterData,
  });

  await params.deps.storage.pageInteractions.patchContentEntityMetadata({
    contentEntityId: params.contentEntityId,
    patch: { media },
  });

  return {
    ...params.entity,
    media,
  };
}

export function selectYoutubeStructuredSummaryData(params: {
  metadata: Partial<YoutubeContentEntity> | null | undefined;
  language: string;
}): StructuredVideoSummary | null {
  return (
    getYoutubePreferredStructuredSummaryData(params.metadata, params.language)
      ?.value ?? null
  );
}

export function selectYoutubeStructuredChapterData(params: {
  metadata: Partial<YoutubeContentEntity> | null | undefined;
  language: string;
}): StructuredVideoChapters | null {
  return (
    getYoutubeStructuredChaptersData(params.metadata, params.language)?.value ??
    null
  );
}

export async function persistYoutubeStructuredSummaryData(params: {
  deps: VideoDataStorageDeps;
  contentEntityId: string;
  metadata: Partial<YoutubeContentEntity> | null | undefined;
  language: string;
  summaryData: StructuredVideoSummary;
}): Promise<Partial<YoutubeContentEntity>> {
  const media = updatePrimaryYoutubeVideoEntry(params.metadata, (video) => ({
    type: "video",
    ...video,
    summary_data: withStructuredVideoSummaryData(
      video?.summary_data,
      params.language,
      params.summaryData,
    ),
  }));

  await params.deps.storage.pageInteractions.patchContentEntityMetadata({
    contentEntityId: params.contentEntityId,
    patch: { media },
  });

  return {
    ...(params.metadata ?? {}),
    ...(media ? { media } : {}),
  };
}

export async function persistYoutubeStructuredChapterData(params: {
  deps: VideoDataStorageDeps;
  contentEntityId: string;
  metadata: Partial<YoutubeContentEntity> | null | undefined;
  language: string;
  chapterData: StructuredVideoChapters;
}): Promise<Partial<YoutubeContentEntity>> {
  const media = updatePrimaryYoutubeVideoEntry(params.metadata, (video) => ({
    type: "video",
    ...video,
    chapter_data: withStructuredVideoChapterData(
      video?.chapter_data,
      params.language,
      params.chapterData,
    ),
  }));

  await params.deps.storage.pageInteractions.patchContentEntityMetadata({
    contentEntityId: params.contentEntityId,
    patch: { media },
  });

  return {
    ...(params.metadata ?? {}),
    ...(media ? { media } : {}),
  };
}

export function captureSummaryDataPersistenceError(params: {
  backendSentry: ProcessTwitterMentionDeps["services"]["backendSentry"];
  error: unknown;
  source: TranscriptSourceBundle["source"];
  contentEntityId: string;
  language: string;
  videoIndex?: number;
}) {
  params.backendSentry.captureException(params.error, {
    context: "twitter-bot:persist-structured-video-summary",
    extras: {
      source: params.source,
      contentEntityId: params.contentEntityId,
      language: params.language,
      videoIndex: params.videoIndex,
    },
  });
}

export function captureChapterDataPersistenceError(params: {
  backendSentry: ProcessTwitterMentionDeps["services"]["backendSentry"];
  error: unknown;
  source: TranscriptSourceBundle["source"];
  contentEntityId: string;
  language: string;
  videoIndex?: number;
}) {
  params.backendSentry.captureException(params.error, {
    context: "twitter-bot:persist-structured-video-chapters",
    extras: {
      source: params.source,
      contentEntityId: params.contentEntityId,
      language: params.language,
      videoIndex: params.videoIndex,
    },
  });
}
