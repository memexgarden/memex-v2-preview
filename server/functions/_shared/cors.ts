import { DEFAULT_LOCAL_MEMEX_WEB_APP_ORIGIN } from "@app/common/features/self-hosting/types.ts";
import type { WrapperOptions } from "./wrapper-options.ts";

const DEFAULT_ALLOWED_ORIGINS = [
  process.env.MEMEX_WEB_APP_ORIGIN?.trim() ||
    DEFAULT_LOCAL_MEMEX_WEB_APP_ORIGIN,
  "https://memex.garden",
  "*",
];

export function withCors(
  response: Response,
  corsHeaders: Record<string, string>,
): Response {
  if (Object.keys(corsHeaders).length === 0) return response;
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(corsHeaders)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function handleCors(
  req: Request,
  options: WrapperOptions,
): { corsHeaders: Record<string, string> } | Response {
  const cors = options.cors ?? {
    allowedOrigins: DEFAULT_ALLOWED_ORIGINS,
    allowCredentials: true,
  };
  const origin = req.headers.get("origin");
  const isCrossOrigin = !!origin;
  let isAllowed = false;
  if (isCrossOrigin) {
    isAllowed = cors.allowedOrigins.some((o) => o === "*" || o === origin);
  }
  const corsHeaders: Record<string, string> = {};
  if (isCrossOrigin && isAllowed) {
    corsHeaders["Access-Control-Allow-Origin"] = origin!;
    if (cors.allowCredentials) {
      corsHeaders["Access-Control-Allow-Credentials"] = "true";
    }
  }
  if (req.method === "OPTIONS") {
    if (!isCrossOrigin) return new Response(null, { status: 204 });
    if (isAllowed) {
      const requestedHeaders = req.headers
        .get("Access-Control-Request-Headers")
        ?.trim();
      const allowHeaders =
        requestedHeaders && requestedHeaders.length > 0
          ? requestedHeaders
          : "Content-Type, Authorization, x-memex-key, x-client-info, x-memex-api-version, x-user-id, userId, x-api-key, apiKey, x-agent-service-token, x-memex-test-fixture-bundle";
      return new Response(null, {
        status: 204,
        headers: {
          ...corsHeaders,
          "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
          "Access-Control-Allow-Headers": allowHeaders,
          "Access-Control-Max-Age": "3600",
        },
      });
    }
    return new Response(JSON.stringify({ error: "Origin not allowed" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }
  return { corsHeaders };
}
