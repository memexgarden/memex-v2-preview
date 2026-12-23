import { Buffer } from "node:buffer";
import { z } from "zod";
import { isAllowedRedirectUri } from "./oauth-redirects";

const emptyStringToUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim().length === 0 ? undefined : value;

const REDIRECT_URI_SCHEMA = z.string().url().refine(isAllowedRedirectUri, {
  message: "Unsupported redirect URI",
});

export const AUTHORIZE_QUERY_SCHEMA = z.object({
  client_id: z.string().min(1),
  redirect_uri: REDIRECT_URI_SCHEMA,
  response_type: z.literal("code"),
  state: z.string().optional(),
  scope: z.string().optional(),
  code_challenge: z.string().min(43).max(256),
  code_challenge_method: z.literal("S256"),
  resource: z.string().optional(),
});

export const CLIENT_REGISTRATION_SCHEMA = z.object({
  client_name: z.preprocess(
    emptyStringToUndefined,
    z.string().trim().min(1).max(200).optional(),
  ),
  client_uri: z.preprocess(emptyStringToUndefined, z.string().url().optional()),
  logo_uri: z.preprocess(emptyStringToUndefined, z.string().url().optional()),
  software_id: z.preprocess(
    emptyStringToUndefined,
    z.string().trim().min(1).max(200).optional(),
  ),
  software_version: z.preprocess(
    emptyStringToUndefined,
    z.string().trim().min(1).max(100).optional(),
  ),
  memex_client_source: z
    .enum(["memex_codex_plugin", "memex_claude_plugin", "memex_grok_plugin"])
    .optional(),
  redirect_uris: z.array(REDIRECT_URI_SCHEMA).min(1),
  grant_types: z
    .array(z.enum(["authorization_code", "refresh_token"]))
    .optional(),
  response_types: z.array(z.literal("code")).optional(),
  token_endpoint_auth_method: z.literal("none").optional(),
});

export type AuthorizationRequest = z.infer<typeof AUTHORIZE_QUERY_SCHEMA>;
export type ClientRegistrationRequest = z.infer<
  typeof CLIENT_REGISTRATION_SCHEMA
>;

export type TokenRequestPayload = {
  grantType: string | null;
  code?: string | null;
  redirectUri?: string | null;
  codeVerifier?: string | null;
  refreshToken?: string | null;
  clientId?: string | null;
  resource?: string | null;
};

export async function parseJsonBody<T>(request: Request): Promise<T> {
  const payload = await request.json().catch(() => {
    throw new Error("Expected a valid JSON request body");
  });

  return payload as T;
}

function extractBasicAuthClientId(request: Request): string | null {
  const authHeader =
    request.headers.get("authorization") ??
    request.headers.get("Authorization");
  if (!authHeader || !/^Basic\s+/i.test(authHeader)) {
    return null;
  }
  const encoded = authHeader.replace(/^Basic\s+/i, "").trim();
  if (!encoded) {
    return null;
  }
  try {
    const decoded = Buffer.from(encoded, "base64").toString("utf8");
    const separatorIndex = decoded.indexOf(":");
    const rawClientId =
      separatorIndex >= 0 ? decoded.slice(0, separatorIndex) : decoded;
    const decodedClientId = decodeURIComponent(rawClientId).trim();
    return decodedClientId.length > 0 ? decodedClientId : null;
  } catch {
    return null;
  }
}

export async function parseTokenRequest(
  request: Request,
): Promise<TokenRequestPayload> {
  const contentType = request.headers.get("content-type") ?? "";
  const basicClientId = extractBasicAuthClientId(request);

  if (contentType.includes("application/json")) {
    const body = await parseJsonBody<Record<string, unknown>>(request);
    return {
      grantType: typeof body.grant_type === "string" ? body.grant_type : null,
      code: typeof body.code === "string" ? body.code : null,
      redirectUri:
        typeof body.redirect_uri === "string" ? body.redirect_uri : null,
      codeVerifier:
        typeof body.code_verifier === "string" ? body.code_verifier : null,
      refreshToken:
        typeof body.refresh_token === "string" ? body.refresh_token : null,
      clientId:
        typeof body.client_id === "string" ? body.client_id : basicClientId,
      resource: typeof body.resource === "string" ? body.resource : null,
    };
  }

  const formData = new URLSearchParams(await request.text());
  return {
    grantType: formData.get("grant_type"),
    code: formData.get("code"),
    redirectUri: formData.get("redirect_uri"),
    codeVerifier: formData.get("code_verifier"),
    refreshToken: formData.get("refresh_token"),
    clientId: formData.get("client_id") ?? basicClientId,
    resource: formData.get("resource"),
  };
}

export type RevokeRequestPayload = {
  token: string | null;
  tokenTypeHint: string | null;
  clientId: string | null;
};

export async function parseRevokeRequest(
  request: Request,
): Promise<RevokeRequestPayload> {
  const contentType = request.headers.get("content-type") ?? "";
  const basicClientId = extractBasicAuthClientId(request);

  if (contentType.includes("application/json")) {
    const body = await parseJsonBody<Record<string, unknown>>(request);
    return {
      token: typeof body.token === "string" ? body.token : null,
      tokenTypeHint:
        typeof body.token_type_hint === "string" ? body.token_type_hint : null,
      clientId:
        typeof body.client_id === "string" ? body.client_id : basicClientId,
    };
  }

  const formData = new URLSearchParams(await request.text());
  return {
    token: formData.get("token"),
    tokenTypeHint: formData.get("token_type_hint"),
    clientId: formData.get("client_id") ?? basicClientId,
  };
}
