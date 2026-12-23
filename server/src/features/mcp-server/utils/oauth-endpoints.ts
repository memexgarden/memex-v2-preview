import { getEnv } from "~/features/core/utils/env";
import { getMemexWebAppOrigin } from "~/features/core/utils/web-app-origin";
import { isLocalHost } from "./oauth-helpers";
import {
  AUTHORIZATION_SERVER_METADATA_PATH,
  getEffectiveRequestPath,
  OAUTH_AUTHORIZE_COMPLETE_PATH,
  OAUTH_AUTHORIZE_PATH,
  OAUTH_REGISTRATION_PATH,
  OAUTH_REVOKE_PATH,
  OAUTH_TOKEN_PATH,
} from "./oauth-request-paths";

export type OAuthResourceContext = {
  origin: string;
  authorizationServerUrl: string;
  resourcePath: string;
  resourceUrl: string;
  protectedResourceMetadataUrl: string;
  authorizationServerMetadataUrl: string;
  authorizationEndpoint: string;
  authorizationCompleteEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint: string;
  registrationEndpoint: string;
  memexAuthUrl: string;
};

function firstHeaderValue(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  return first && first.length > 0 ? first : null;
}

function resolvePublicOrigin(request: Request): string {
  const configuredOrigin = getEnv("MEMEX_PUBLIC_ORIGIN").trim();
  if (configuredOrigin) return new URL(configuredOrigin).origin;
  const url = new URL(request.url);
  let forwardedHost = firstHeaderValue(
    request.headers.get("x-memex-forwarded-host") ??
      request.headers.get("x-forwarded-host"),
  );
  const forwardedProto = firstHeaderValue(
    request.headers.get("x-memex-forwarded-proto") ??
      request.headers.get("x-forwarded-proto"),
  );

  if (
    forwardedHost &&
    isLocalHost(forwardedHost) &&
    isLocalHost(url.hostname) &&
    !forwardedHost.includes(":") &&
    url.port
  ) {
    forwardedHost = url.host;
  }

  return forwardedHost
    ? `${forwardedProto || url.protocol.replace(":", "")}://${forwardedHost}`
    : `${url.protocol}//${url.host}`;
}

export function buildBaseAuthContext(request: Request) {
  const url = new URL(request.url);
  const origin = resolvePublicOrigin(request);
  const originHostname = new URL(origin).hostname;
  const effectiveRequestPath = getEffectiveRequestPath(request);
  const isDirectFunctionsPath =
    effectiveRequestPath === "/api/v1/functions/mcp-server" ||
    effectiveRequestPath.startsWith("/api/v1/functions/mcp-server/");
  const authorizationServerUrl =
    isLocalHost(url.hostname) && isDirectFunctionsPath
      ? `${origin}/api/v1/functions/mcp-server`
      : effectiveRequestPath === "/api" ||
          effectiveRequestPath.startsWith("/api/")
        ? `${origin}/api`
        : origin;
  const configuredAuthUrl = getEnv("MEMEX_PUBLIC_ORIGIN").trim()
    ? `${origin}/auth`
    : getEnv("MEMEX_MCP_AUTH_URL").trim();
  const memexAuthUrl = configuredAuthUrl
    ? configuredAuthUrl.replace(/\/+$/, "")
    : isLocalHost(originHostname)
      ? `${getMemexWebAppOrigin()}/auth`
      : `${origin}/auth`;

  return {
    origin,
    authorizationServerUrl,
    authorizationServerMetadataUrl: `${authorizationServerUrl}${AUTHORIZATION_SERVER_METADATA_PATH}`,
    authorizationEndpoint: `${authorizationServerUrl}${OAUTH_AUTHORIZE_PATH}`,
    authorizationCompleteEndpoint: `${authorizationServerUrl}${OAUTH_AUTHORIZE_COMPLETE_PATH}`,
    tokenEndpoint: `${authorizationServerUrl}${OAUTH_TOKEN_PATH}`,
    revocationEndpoint: `${authorizationServerUrl}${OAUTH_REVOKE_PATH}`,
    registrationEndpoint: `${authorizationServerUrl}${OAUTH_REGISTRATION_PATH}`,
    memexAuthUrl,
  };
}
