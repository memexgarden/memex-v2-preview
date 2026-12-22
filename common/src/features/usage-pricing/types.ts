import type { ContentApiContentType } from "../content-api/types";

export const USD_MICROS_PER_USD = 1_000_000;

export function usdToUsageMicros(amountUsd: number): number {
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
    return 0;
  }

  return Math.round(amountUsd * USD_MICROS_PER_USD);
}

export const USAGE_PRICE_USD = {
  AI_USAGE_PER_1000_TOKENS: 0.005,
  AI_CHAT_THREAD: 0.05,
  SAVED_PAGE: 0.02,
  SAVED_IMAGE: 0.02,
  SAVED_TWEET: 0.04,
  SAVED_LINKEDIN_POST: 0.02,
  SAVED_FACEBOOK_POST: 0.02,
  SAVED_REDDIT_POST: 0.02,
  SAVED_TWITTER_PROFILE: 0.04,
  SAVED_YOUTUBE_VIDEO: 0.02,
  SAVED_TIKTOK_VIDEO: 0.02,
  PDF_PER_PAGE_BLOCK: 0.02,
  AI_REQUEST_PER_TURN: 0.03,
  API_PER_REQUEST: 0,
  AUTO_TAG_AI_PROMPT_PER_BILLING_INTERVAL: 0.01,
  TRANSCRIPTION_PER_HOUR: 0.2,
  TRANSCRIPTION_WITH_SPEAKER_ID_PER_HOUR: 0.2,
  TRANSCRIPTION_PREMIUM_PER_HOUR: 0.7,
} as const;

export const TRANSCRIPTION_BILLING_INTERVAL_SECONDS = 5 * 60;

export const USAGE_LIST_PRICE_MICROS = Object.fromEntries(
  Object.entries(USAGE_PRICE_USD).map(([key, amountUsd]) => [
    key,
    usdToUsageMicros(amountUsd),
  ]),
) as Record<keyof typeof USAGE_PRICE_USD, number>;

export const USAGE_BALANCE_EPSILON_MICROS = 1;

export function normalizeUsageMicros(value: number | null | undefined): number {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value > USAGE_BALANCE_EPSILON_MICROS
    ? Math.round(value)
    : 0;
}

export const MANAGED_CONTENT_FETCH_USAGE_MICROS = {
  twitter: USAGE_LIST_PRICE_MICROS.SAVED_TWEET / 2,
  twitterProfile: USAGE_LIST_PRICE_MICROS.SAVED_TWITTER_PROFILE / 2,
  youtube: USAGE_LIST_PRICE_MICROS.SAVED_YOUTUBE_VIDEO / 2,
  youtubeShorts: USAGE_LIST_PRICE_MICROS.SAVED_YOUTUBE_VIDEO / 2,
  rumble: USAGE_LIST_PRICE_MICROS.SAVED_YOUTUBE_VIDEO / 2,
  tiktok: USAGE_LIST_PRICE_MICROS.SAVED_TIKTOK_VIDEO / 2,
  instagram: USAGE_LIST_PRICE_MICROS.SAVED_FACEBOOK_POST / 2,
  instagramProfile: USAGE_LIST_PRICE_MICROS.SAVED_PAGE / 2,
  linkedin: USAGE_LIST_PRICE_MICROS.SAVED_LINKEDIN_POST / 2,
  linkedinProfile: USAGE_LIST_PRICE_MICROS.SAVED_PAGE / 2,
  linkedinCompany: USAGE_LIST_PRICE_MICROS.SAVED_PAGE / 2,
  facebook: USAGE_LIST_PRICE_MICROS.SAVED_FACEBOOK_POST / 2,
  reddit: USAGE_LIST_PRICE_MICROS.SAVED_REDDIT_POST / 2,
} satisfies Record<ContentApiContentType, number>;

// One credit is one US cent of usage balance.
export const USAGE_MICROS_PER_CREDIT = USD_MICROS_PER_USD / 100;
