import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type {
  Reddit3PostResponse,
  Reddit60SubredditAboutResponse,
} from "../types";

const TEST_DIR = __dirname;

const REDDIT_FIXTURE_URL =
  "https://www.reddit.com/r/Supplements/comments/1n7e3n9/largest_summary_of_supplements_for_depression/";
const REDDIT_VIDEO_FIXTURE_URL =
  "https://www.reddit.com/r/HubermanSerious/comments/1r46b4r/feeling_like_sht_try_the_huberman_inspired/";

type RecordedReddit3ApiResponse = {
  status: number;
  headers: Record<string, string>;
  body: Reddit3PostResponse;
};

type RecordedSubredditAboutResponse = Reddit60SubredditAboutResponse;

export type LoadedRedditFixture = {
  rawResponse: RecordedReddit3ApiResponse;
  rawBody: Reddit3PostResponse;
  postUrl: string;
  rateLimitHeaders: Record<string, string>;
  status: number;
};

export type LoadedSubredditFixture = {
  rawBody: Reddit60SubredditAboutResponse;
  subredditName: string;
};

function loadRecordedRedditFixture(params: {
  fileName: string;
  postUrl: string;
}): LoadedRedditFixture {
  const rawFixturePath = resolve(TEST_DIR, params.fileName);
  if (!existsSync(rawFixturePath)) {
    throw new Error("Reddit test fixture is missing");
  }

  const rawResponse = JSON.parse(
    readFileSync(rawFixturePath, "utf8"),
  ) as RecordedReddit3ApiResponse;

  return {
    rawResponse,
    rawBody: rawResponse.body,
    postUrl: params.postUrl,
    rateLimitHeaders: rawResponse.headers,
    status: rawResponse.status,
  };
}

export function loadRedditFixture(): LoadedRedditFixture {
  return loadRecordedRedditFixture({
    fileName: "reddit3-post-1n7e3n9-response.json",
    postUrl: REDDIT_FIXTURE_URL,
  });
}

export function loadRedditVideoFixture(): LoadedRedditFixture {
  return loadRecordedRedditFixture({
    fileName: "reddit3-post-1r46b4r-response.json",
    postUrl: REDDIT_VIDEO_FIXTURE_URL,
  });
}

export function loadSubredditFixture(): LoadedSubredditFixture {
  const rawFixturePath = resolve(
    TEST_DIR,
    "subreddit-about-pkms-response.json",
  );
  if (!existsSync(rawFixturePath)) {
    throw new Error("Subreddit test fixture is missing");
  }

  return {
    rawBody: JSON.parse(
      readFileSync(rawFixturePath, "utf8"),
    ) as RecordedSubredditAboutResponse,
    subredditName: "PKMS",
  };
}
