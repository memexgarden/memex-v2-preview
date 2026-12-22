import { MEMEX_PUBLIC_ENDPOINT_PATHS } from "../../../../../../../../common/src/features/self-hosting/endpoints";
import { isPublicGatewayPathAtOrBelow } from "../../../../../../../../common/src/features/self-hosting/public-gateway-routes";

const UPSTREAM_TIMEOUT_AUTH_MS = 10_000;
const UPSTREAM_TIMEOUT_STANDARD_MS = 30_000;
const UPSTREAM_TIMEOUT_LONG_RUNNING_MS = 120_000;

const isWebSocketUpgradeRequest = (request: Request): boolean =>
  request.headers.get("upgrade")?.toLowerCase() === "websocket";

export const resolveUpstreamTimeoutMs = (
  request: Request,
  env: { PROVIDER_RUNTIME_ORIGIN: string; TRANSCRIPTION_ORIGIN: string },
  upstreamPath: string,
  upstreamOrigin: string,
  incomingPathname: string,
): number | undefined => {
  if (isWebSocketUpgradeRequest(request)) {
    return undefined;
  }
  if (
    isPublicGatewayPathAtOrBelow(
      upstreamPath,
      MEMEX_PUBLIC_ENDPOINT_PATHS.authApi,
    )
  ) {
    return UPSTREAM_TIMEOUT_AUTH_MS;
  }
  if (
    isPublicGatewayPathAtOrBelow(
      upstreamPath,
      MEMEX_PUBLIC_ENDPOINT_PATHS.rest,
    ) ||
    isPublicGatewayPathAtOrBelow(
      upstreamPath,
      MEMEX_PUBLIC_ENDPOINT_PATHS.storage,
    ) ||
    isPublicGatewayPathAtOrBelow(
      incomingPathname,
      MEMEX_PUBLIC_ENDPOINT_PATHS.media,
    )
  ) {
    return UPSTREAM_TIMEOUT_STANDARD_MS;
  }
  if (
    isPublicGatewayPathAtOrBelow(
      upstreamPath,
      MEMEX_PUBLIC_ENDPOINT_PATHS.functions,
    ) ||
    isPublicGatewayPathAtOrBelow(
      upstreamPath,
      MEMEX_PUBLIC_ENDPOINT_PATHS.realtime,
    ) ||
    upstreamOrigin === env.TRANSCRIPTION_ORIGIN ||
    upstreamOrigin === env.PROVIDER_RUNTIME_ORIGIN
  ) {
    return UPSTREAM_TIMEOUT_LONG_RUNNING_MS;
  }
  return UPSTREAM_TIMEOUT_STANDARD_MS;
};

export const isUpstreamTimeoutError = (error: unknown): boolean => {
  if (typeof error === "object" && error !== null && "name" in error) {
    return error.name === "TimeoutError" || error.name === "AbortError";
  }
  return false;
};
