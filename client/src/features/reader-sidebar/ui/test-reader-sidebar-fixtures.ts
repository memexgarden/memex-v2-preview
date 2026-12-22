import type {
  ContentEntity,
  TweetContentEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/page-interactions/id-policy";
import instagramTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/f7b5c5e9-9a24-576b-93b2-644bfb92af65/transcript/b28fd7bc460a05af2cb4aa7b4c4780dc0e04908e2336063439abb387c45d8bea.json";
import youtubeTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/05748175-a66b-5466-953d-69a9803c324f/transcript/da9f6b5454a8c616a34752d7f60090f3579dd0ca92005b72b469d41385ca2ddf.json";

// Seeded fixtures: the YouTube video row in
// server/database/seed/landing-demo-diverse-library.sql with its transcript
// body, and the transcript body of the seeded Instagram reel.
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
export const YOUTUBE_TRANSCRIPT = youtubeTranscriptJson.en;
export const REEL_TRANSCRIPT = instagramTranscriptJson.en;
export const REEL_URL =
  "https://www.instagram.com/reel/C_3cMISKU_Q/?utm_source=ig_web_button_share_sheet";
// The seeded post that links this tweet: landing-demo-diverse-library.sql.
export const TWEET_ID = "1734309773535752457";
export const TWEET_URL = `https://x.com/jacksondahl/status/${TWEET_ID}`;
export const TWEET_ENTITY_ID = mapSharedContentIdDeterministicSync({
  type: "twitter",
  externalId: TWEET_ID,
});

export function tweetWithVideoTranscript(): TweetContentEntity {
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
        transcript: { en: REEL_TRANSCRIPT },
      },
    ],
    created_at: 0,
    updated_at: 0,
  };
}

export function reelWithVideoTranscript(jobId?: string): ContentEntity {
  return {
    id: "f7b5c5e9-9a24-576b-93b2-644bfb92af65",
    type: "instagram",
    url: REEL_URL,
    media: [
      jobId == null
        ? {
            type: "video",
            original_url: REEL_URL,
            transcript: { en: REEL_TRANSCRIPT },
          }
        : { type: "video", original_url: REEL_URL },
    ],
    created_at: 0,
    updated_at: 0,
    ...(jobId == null ? {} : { jobId }),
  } as ContentEntity;
}

export function youtubeResult() {
  return {
    entityId: YOUTUBE_ENTITY.id,
    entity: YOUTUBE_ENTITY,
    transcript: YOUTUBE_TRANSCRIPT.map((segment) => ({
      ...segment,
      start: segment.offset,
    })),
    transcriptStatus: "available" as const,
    transcriptText: YOUTUBE_TRANSCRIPT.map((segment) => segment.text).join(" "),
  };
}
