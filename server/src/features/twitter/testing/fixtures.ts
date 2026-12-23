import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import type { MediaTranscriptionResponse } from "~/features/media-transcription/types";
import { normalizeTwttrApiTweetPayload } from "../utils/normalize-twttrapi-payload";

const TEST_DIR = __dirname;
const TWTTRAPI_FIXTURES_DIR = resolve(TEST_DIR, "twttrapi");

export const RAW_TWEET_FIXTURE_PATH = resolve(
  TEST_DIR,
  "tweet-2033205282717741395.json",
);
const RAW_TWEET_DERIVED_FIXTURE_PATH = resolve(
  TEST_DIR,
  "tweet-2033205282717741395.derived-fixture.json",
);
const RAW_CLOUDFLARE_FIXTURE_PATH = resolve(
  TEST_DIR,
  "tweet-2033205282717741395.cloudflare-transcription.json",
);
const RAW_GROQ_FIXTURE_PATH = resolve(
  TEST_DIR,
  "tweet-2033205282717741395.groq-transcription.json",
);
const RAW_TWEET_YOUTUBE_REFERENCE_FIXTURE_PATH = resolve(
  TEST_DIR,
  "tweet-2038284524535316686.json",
);
const RAW_TWTTRAPI_TWEET_FIXTURE_PATH = resolve(
  TWTTRAPI_FIXTURES_DIR,
  "tweet-2033205282717741395.json.gz.base64",
);
export const TWEET_FIXTURE_ID = "2033205282717741395";
const TWEET_FIXTURE_URL = "https://x.com/signulll/status/2033205282717741395";
const TWEET_FIXTURE_VIDEO_URL =
  "https://video.twimg.com/amplify_video/2033205206637322240/pl/hDCbSnwRzCVenx3M.m3u8?v=c32";
const TWEET_YOUTUBE_REFERENCE_FIXTURE_ID = "2038284524535316686";
const TWEET_YOUTUBE_REFERENCE_FIXTURE_URL =
  "https://x.com/lennysan/status/2038284524535316686";
const TWEET_YOUTUBE_REFERENCE_VIDEO_ID = "DIa0MYJzM5I";
const TWEET_YOUTUBE_REFERENCE_VIDEO_URL =
  "https://www.youtube.com/watch?v=DIa0MYJzM5I";

export type LoadedTweetVideoTranscriptFixture = {
  derived: {
    imageOnlyDescription: string;
    mixedTopLevelImageDescription: string;
    mixedThumbnailDescription: string;
    videoSummary: string;
    videoThumbnailDescription: string;
  };
  transcriptionResponse: MediaTranscriptionResponse;
  transcriptionVideoUrl: string;
  transcriptSearchPhrase: string;
  tweetId: string;
  tweetUrl: string;
  tweetPayload: unknown;
};

export type LoadedTweetYoutubeReferenceFixture = {
  tweetId: string;
  tweetUrl: string;
  youtubeVideoId: string;
  youtubeUrl: string;
  tweetPayload: unknown;
};

function loadCompressedTwttrApiFixture(path: string): unknown {
  return JSON.parse(
    gunzipSync(
      Buffer.from(readFileSync(path, "utf8").trim(), "base64"),
    ).toString("utf8"),
  );
}

function mapGroqFixtureToCloudflareResponse(
  payload: string,
): MediaTranscriptionResponse {
  const groqResponse = JSON.parse(payload) as {
    text?: string;
    language?: string;
    segments?: Array<{
      start: number;
      end: number;
      text: string;
    }>;
  };

  return {
    text: groqResponse.text,
    segments: groqResponse.segments,
    transcription_info: {
      language: groqResponse.language,
    },
  };
}

export function loadTweetVideoTranscriptFixture(): LoadedTweetVideoTranscriptFixture {
  if (!existsSync(RAW_TWTTRAPI_TWEET_FIXTURE_PATH)) {
    throw new Error("Tweet video transcript fixtures are missing");
  }
  if (!existsSync(RAW_TWEET_DERIVED_FIXTURE_PATH)) {
    throw new Error("Tweet derived fixture is missing");
  }

  const transcriptionResponse = existsSync(RAW_CLOUDFLARE_FIXTURE_PATH)
    ? (JSON.parse(
        readFileSync(RAW_CLOUDFLARE_FIXTURE_PATH, "utf8"),
      ) as MediaTranscriptionResponse)
    : existsSync(RAW_GROQ_FIXTURE_PATH)
      ? mapGroqFixtureToCloudflareResponse(
          readFileSync(RAW_GROQ_FIXTURE_PATH, "utf8"),
        )
      : null;

  if (!transcriptionResponse) {
    throw new Error("Tweet transcription fixture is missing");
  }

  const firstSegment = transcriptionResponse.segments?.find(
    (segment) =>
      typeof segment.text === "string" && segment.text.trim().length > 0,
  );
  if (!firstSegment) {
    throw new Error("Transcription fixture is missing transcript segments");
  }

  return {
    derived: JSON.parse(
      readFileSync(RAW_TWEET_DERIVED_FIXTURE_PATH, "utf8"),
    ) as LoadedTweetVideoTranscriptFixture["derived"],
    transcriptionResponse,
    transcriptionVideoUrl: TWEET_FIXTURE_VIDEO_URL,
    transcriptSearchPhrase: firstSegment.text
      .trim()
      .split(/\s+/)
      .slice(0, 6)
      .join(" "),
    tweetId: TWEET_FIXTURE_ID,
    tweetUrl: TWEET_FIXTURE_URL,
    tweetPayload: normalizeTwttrApiTweetPayload(
      loadCompressedTwttrApiFixture(RAW_TWTTRAPI_TWEET_FIXTURE_PATH),
    ),
  };
}

export function loadTweetYoutubeReferenceFixture(): LoadedTweetYoutubeReferenceFixture {
  if (!existsSync(RAW_TWEET_YOUTUBE_REFERENCE_FIXTURE_PATH)) {
    throw new Error("Tweet youtube reference fixture is missing");
  }

  return {
    tweetId: TWEET_YOUTUBE_REFERENCE_FIXTURE_ID,
    tweetUrl: TWEET_YOUTUBE_REFERENCE_FIXTURE_URL,
    youtubeVideoId: TWEET_YOUTUBE_REFERENCE_VIDEO_ID,
    youtubeUrl: TWEET_YOUTUBE_REFERENCE_VIDEO_URL,
    tweetPayload: JSON.parse(
      readFileSync(RAW_TWEET_YOUTUBE_REFERENCE_FIXTURE_PATH, "utf8"),
    ),
  };
}
