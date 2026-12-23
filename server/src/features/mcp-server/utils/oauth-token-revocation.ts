import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { sha256 } from "./oauth-crypto";
import {
  parseRevokeRequest,
  type RevokeRequestPayload,
} from "./oauth-request-parsing";
import { createOAuthErrorResponse } from "./oauth-responses";

export async function handleTokenRevocation(
  request: Request,
  deps: FunctionHandlerDeps,
): Promise<Response> {
  const storage = deps.storage.mcpServer;
  let payload: RevokeRequestPayload;
  try {
    payload = await parseRevokeRequest(request);
  } catch (error) {
    return createOAuthErrorResponse(
      "invalid_request",
      error instanceof Error
        ? error.message
        : "Expected a valid revocation request body.",
    );
  }

  const token = payload.token?.trim();
  if (!token) {
    return createOAuthErrorResponse(
      "invalid_request",
      "Missing token parameter.",
    );
  }

  const clientId = payload.clientId?.trim() || null;
  if (clientId) {
    const client = await storage.getClientByClientId(clientId);
    if (!client || client.disabled_at != null) {
      return createOAuthErrorResponse(
        "invalid_client",
        "Unknown connector client.",
        401,
      );
    }
  }

  const tokenHash = await sha256(token);
  const tryRevokeAccessToken = async (): Promise<boolean> => {
    const accessToken = await storage.getAccessTokenByHash(tokenHash);
    if (!accessToken) {
      return false;
    }
    if (clientId && accessToken.client_id !== clientId) {
      return false;
    }
    await storage.revokeAccessToken(tokenHash);
    return true;
  };

  const tryRevokeRefreshToken = async (): Promise<boolean> => {
    const refreshToken = await storage.getRefreshTokenByHash(tokenHash);
    if (!refreshToken) {
      return false;
    }
    if (clientId && refreshToken.client_id !== clientId) {
      return false;
    }
    await storage.revokeRefreshToken(tokenHash);
    return true;
  };

  if (payload.tokenTypeHint === "refresh_token") {
    const revoked = await tryRevokeRefreshToken();
    if (!revoked) {
      await tryRevokeAccessToken();
    }
  } else {
    const revoked = await tryRevokeAccessToken();
    if (!revoked) {
      await tryRevokeRefreshToken();
    }
  }

  return new Response(null, {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    },
  });
}
