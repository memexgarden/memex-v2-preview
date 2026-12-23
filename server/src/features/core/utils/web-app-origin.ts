import { normalizeMemexPublicOrigin } from "@app/common/features/core/utils/public-endpoints";
import {
  DEFAULT_LOCAL_MEMEX_WEB_APP_ORIGIN,
  HOSTED_MEMEX_PUBLIC_ORIGIN,
} from "@app/common/features/self-hosting/types";
import { getEnv, isEmulator } from "./env";

export function getConfiguredMemexWebAppOrigin(): string {
  return (
    getEnv("MEMEX_PUBLIC_ORIGIN").trim() ||
    getEnv("MEMEX_WEB_APP_ORIGIN").trim()
  );
}

export function getDefaultMemexWebAppOrigin(): string {
  return isEmulator()
    ? DEFAULT_LOCAL_MEMEX_WEB_APP_ORIGIN
    : HOSTED_MEMEX_PUBLIC_ORIGIN;
}

export function getMemexWebAppOrigin(): string {
  const configuredOrigin = getConfiguredMemexWebAppOrigin();
  if (configuredOrigin) {
    return normalizeMemexPublicOrigin(configuredOrigin);
  }

  return getDefaultMemexWebAppOrigin();
}

export function getMemexCorsAllowedOrigins(): string[] {
  return Array.from(
    new Set([getMemexWebAppOrigin(), HOSTED_MEMEX_PUBLIC_ORIGIN, "*"]),
  );
}
