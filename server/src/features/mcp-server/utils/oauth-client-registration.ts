import { Effect } from "effect";
import type { Json } from "@app/common/features/core/database/database.types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { MCP_DEFAULT_SCOPES } from "./constants";
import { generateOpaqueToken } from "./oauth-crypto";
import {
  CLIENT_REGISTRATION_SCHEMA,
  type ClientRegistrationRequest,
  parseJsonBody,
} from "./oauth-request-parsing";
import { createOAuthErrorResponse, jsonResponse } from "./oauth-responses";
import { serializeScopes } from "./oauth-scopes";

type OAuthClientMetadata = Json;

export function handleDynamicClientRegistration(
  request: Request,
  deps: FunctionHandlerDeps,
): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    const storage = deps.storage.mcpServer;
    const rawBody = yield* attempt(() =>
      parseJsonBody<ClientRegistrationRequest>(request),
    ).pipe(
      Effect.catch((error) =>
        Effect.succeed(
          createOAuthErrorResponse(
            "invalid_client_metadata",
            error instanceof Error
              ? error.message
              : "Expected a valid JSON request body.",
          ),
        ),
      ),
    );
    if (rawBody instanceof Response) return rawBody;

    const parsedResult = CLIENT_REGISTRATION_SCHEMA.safeParse(rawBody);
    if (!parsedResult.success) {
      const firstIssue = parsedResult.error.issues[0];
      const errorCode =
        firstIssue?.path[0] === "redirect_uris"
          ? "invalid_redirect_uri"
          : "invalid_client_metadata";
      return createOAuthErrorResponse(
        errorCode,
        firstIssue?.message ?? "Invalid client registration metadata.",
      );
    }
    const payload = parsedResult.data;

    const clientId = `memex_${generateOpaqueToken(18)}`;
    const clientName = payload.client_name?.trim() || "Memex API client";
    const grantTypes =
      payload.grant_types && payload.grant_types.length > 0
        ? payload.grant_types
        : ["authorization_code", "refresh_token"];
    const responseTypes =
      payload.response_types && payload.response_types.length > 0
        ? payload.response_types
        : ["code"];

    yield* attempt(() =>
      storage.createClient({
        client_id: clientId,
        client_name: clientName,
        redirect_uris: payload.redirect_uris,
        grant_types: grantTypes,
        response_types: responseTypes,
        token_endpoint_auth_method:
          payload.token_endpoint_auth_method ?? "none",
        scope: serializeScopes([...MCP_DEFAULT_SCOPES]),
        metadata: payload as unknown as OAuthClientMetadata,
      }),
    );

    return jsonResponse(
      {
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: clientName,
        redirect_uris: payload.redirect_uris,
        grant_types: grantTypes,
        response_types: responseTypes,
        token_endpoint_auth_method:
          payload.token_endpoint_auth_method ?? "none",
        scope: serializeScopes([...MCP_DEFAULT_SCOPES]),
      },
      201,
    );
  });
}
