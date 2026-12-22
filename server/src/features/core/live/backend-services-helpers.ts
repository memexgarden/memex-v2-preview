import { getEnv, isEmulator } from "../utils/env";
import { resolveMemexApiUrl } from "@app/common/features/core/utils/public-endpoints";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";

const DEFAULT_LOCAL_MEDIA_TRANSCRIPTION_SERVICE_URL =
  "http://127.0.0.1:8082/transcribe";
const getDefaultProdMediaTranscriptionServiceUrl = (): string =>
  `${resolveMemexApiUrl(
    getEnv("MEMEX_PUBLIC_ORIGIN") || HOSTED_MEMEX_PUBLIC_ORIGIN,
    "transcription/transcribe",
  )}?source=backend`;
export function resolveMediaTranscriptionServiceUrl(): string {
  const defaultProductionUrl = getDefaultProdMediaTranscriptionServiceUrl();
  const configuredUrl = getEnv("MEDIA_TRANSCRIPTION_SERVICE_URL");

  if (
    isEmulator() &&
    (!configuredUrl || configuredUrl === defaultProductionUrl)
  ) {
    return DEFAULT_LOCAL_MEDIA_TRANSCRIPTION_SERVICE_URL;
  }

  return configuredUrl || defaultProductionUrl;
}
export function readFirecrawlConfig() {
  const maxConcurrency = Number.parseInt(
    getEnv("FIRECRAWL_SCRAPE_CONCURRENCY").trim(),
    10,
  );
  return {
    apiKey: getEnv("FIRECRAWL_API_KEY").trim(),
    baseUrl:
      getEnv("FIRECRAWL_API_BASE_URL").trim() || "https://api.firecrawl.dev",
    maxConcurrency:
      Number.isFinite(maxConcurrency) && maxConcurrency > 0
        ? maxConcurrency
        : 2,
  };
}

export function getPositiveIntegerEnvValue(
  envKey: string,
  fallbackValue?: number,
): number | undefined {
  const rawValue = getEnv(envKey)?.trim();
  if (!rawValue?.length) {
    return fallbackValue;
  }

  const parsedValue = Number(rawValue);
  if (!Number.isFinite(parsedValue) || parsedValue <= 0) {
    return fallbackValue;
  }

  return Math.trunc(parsedValue);
}

export function getFirstConfiguredEnvValue(
  envKeys: string[],
): string | undefined {
  for (const envKey of envKeys) {
    const value = getEnv(envKey).trim();
    if (value.length > 0) {
      return value;
    }
  }

  return undefined;
}

export function resolveXApiConfig(): {
  bearerToken: string;
} {
  return {
    bearerToken:
      getFirstConfiguredEnvValue([
        "X_API_BEARER_TOKEN",
        "TWITTER_BOT_BEARER_TOKEN",
        "X_BEARER_TOKEN",
        "TWITTER_BEARER_TOKEN",
      ]) ?? "",
  };
}
