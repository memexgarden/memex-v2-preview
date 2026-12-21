import { getEnv, isEmulator } from "../utils/env";
import {
  HOSTED_MEMEX_PUBLIC_ORIGIN,
  resolveMemexApiUrl,
} from "@app/common/features/self-hosting/endpoints";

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
