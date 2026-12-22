import type {
  ContentEntity,
  TweetContentEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";

// Seeded fixtures: the YouTube video row in
// server/database/seed/landing-demo-diverse-library.sql. The tests import the
// seeded transcript bodies, because only test files may import the server
// workspace.

/** A seeded transcript body: server/database/seed/object-storage/content-bodies. */
export type SeededTranscript = {
  offset: number;
  duration: number;
  text: string;
}[];

export const YOUTUBE_VIDEO_ID = "m_Pj7-q_P_Y";
export const YOUTUBE_URL = `https://www.youtube.com/watch?v=${YOUTUBE_VIDEO_ID}`;
export const YOUTUBE_ENTITY: YoutubeContentEntity = {
  id: "05748175-a66b-5466-953d-69a9803c324f",
  type: "youtube",
  external_id: YOUTUBE_VIDEO_ID,
  url: YOUTUBE_URL,
  title: "America’s largest grocery store should be out of business",
  description: "",
  published_at: 0,
  created_at: 0,
  updated_at: 0,
};
export const REEL_URL =
  "https://www.instagram.com/reel/C_3cMISKU_Q/?utm_source=ig_web_button_share_sheet";
// The seeded post that links this tweet: landing-demo-diverse-library.sql.
export const TWEET_ID = "1734309773535752457";
export const TWEET_URL = `https://x.com/jacksondahl/status/${TWEET_ID}`;
export const TWEET_ENTITY_ID = mapSharedContentIdDeterministicSync({
  type: "twitter",
  externalId: TWEET_ID,
});

export function tweetWithVideoTranscript(
  transcript: SeededTranscript,
): TweetContentEntity {
  return {
    id: TWEET_ENTITY_ID,
    type: "twitter",
    external_id: TWEET_ID,
    url: TWEET_URL,
    author_name: "Jackson Dahl",
    author_handle: "jacksondahl",
    text: "",
    media: [
      {
        type: "video",
        original_url: TWEET_URL,
        transcript: { en: transcript },
      },
    ],
    created_at: 0,
    updated_at: 0,
  };
}

export function reelWithVideoTranscript(
  transcript: SeededTranscript,
  jobId?: string,
): ContentEntity {
  return {
    id: "f7b5c5e9-9a24-576b-93b2-644bfb92af65",
    type: "instagram",
    url: REEL_URL,
    media: [
      jobId == null
        ? {
            type: "video",
            original_url: REEL_URL,
            transcript: { en: transcript },
          }
        : { type: "video", original_url: REEL_URL },
    ],
    created_at: 0,
    updated_at: 0,
    ...(jobId == null ? {} : { jobId }),
  } as ContentEntity;
}

export function youtubeResult(transcript: SeededTranscript) {
  return {
    entityId: YOUTUBE_ENTITY.id,
    entity: YOUTUBE_ENTITY,
    transcript: transcript.map((segment) => ({
      ...segment,
      start: segment.offset,
    })),
    transcriptStatus: "available" as const,
    transcriptText: transcript.map((segment) => segment.text).join(" "),
  };
}
