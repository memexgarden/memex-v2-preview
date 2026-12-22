import type { OpenRouterBillingCredential } from "@app/common/features/ai-runtime/provider-runtime-service";
import type { AiRuntimeConnection, AiRuntimeProvider } from "../../core/types";
import type { AuthenticatedRequest } from "../../core/utils/authenticated-request";
import {
  AI_RUNTIME_PROVIDERS,
  aiRuntimeProviderSupportsSubscription,
} from "../../core/utils/common-runtime-values";
import { encodeNdjson, readJsonBody, writeJson } from "../../core/utils/http";
import { corsHeaders, wantsNdjson } from "../../core/utils/request-headers";
import type { ConnectionValidationLogic } from "../logic/connection-validation-logic";
import type { ProviderConnectionsLogic } from "../logic/provider-connections-logic";
import {
  isTerminalCeremony,
  type SubscriptionAuthCoordinator,
} from "../utils/subscription-auth-coordinator";

interface ConnectionRouteDeps {
  connections: Pick<
    ProviderConnectionsLogic,
    "connectApiKey" | "get" | "revoke"
  >;
  subscriptionAuth: Pick<
    SubscriptionAuthCoordinator,
    "start" | "get" | "subscribe" | "submitCode" | "cancel"
  >;
  connectionValidation: Pick<ConnectionValidationLogic, "validate">;
  models: {
    list(params: { userId: string; connectionId: string }): Promise<unknown>;
    refresh(params: { userId: string; connectionId: string }): Promise<unknown>;
  };
  /** Starts the first model discovery of a new connection. */
  initializeModels(connection?: AiRuntimeConnection): void;
}

function isProvider(value: unknown): value is AiRuntimeProvider {
  return AI_RUNTIME_PROVIDERS.includes(value as AiRuntimeProvider);
}

/** Answers the `/connections/…` routes. Returns false for another path. */
export async function handleConnectionRequest(
  deps: ConnectionRouteDeps,
  { request, response, url, auth }: AuthenticatedRequest,
): Promise<boolean> {
  if (request.method === "POST" && url.pathname === "/connections/api-key") {
    const body = await readJsonBody<{
      provider?: unknown;
      apiKey?: string;
      label?: string;
      billingCredential?: OpenRouterBillingCredential;
    }>(request);
    if (!isProvider(body.provider) || !body.apiKey?.trim()) {
      throw new Error("provider and apiKey are required");
    }
    // Only billing can supply the independently encrypted billing copy.
    if (body.provider === "openrouter" && !auth.isServiceAuthenticated) {
      writeJson(
        response,
        403,
        {
          error: "Manage the OpenRouter key through account settings",
        },
        corsHeaders(),
      );
      return true;
    }
    const { connection, created } = await deps.connections.connectApiKey({
      userId: auth.userId,
      provider: body.provider,
      apiKey: body.apiKey.trim(),
      label: body.label,
      billingCredential: body.billingCredential,
    });
    writeJson(response, created ? 201 : 200, { connection }, corsHeaders());
    return true;
  }

  if (
    request.method === "POST" &&
    url.pathname === "/connections/subscription/start"
  ) {
    const body = await readJsonBody<{
      provider?: unknown;
      label?: string;
    }>(request);
    if (!isProvider(body.provider)) throw new Error("provider is required");
    if (!aiRuntimeProviderSupportsSubscription(body.provider)) {
      throw new Error(`${body.provider} does not support subscription login`);
    }
    const ceremony = await deps.subscriptionAuth.start({
      userId: auth.userId,
      provider: body.provider,
      displayName: body.label?.trim() || `${body.provider} subscription`,
    });
    writeJson(response, 202, { ceremony }, corsHeaders());
    return true;
  }

  const subscriptionMatch = url.pathname.match(
    /^\/connections\/subscription\/([^/]+)$/,
  );
  if (request.method === "GET" && subscriptionMatch) {
    const ceremonyId = decodeURIComponent(subscriptionMatch[1]);
    const ceremony = deps.subscriptionAuth.get(auth.userId, ceremonyId);
    deps.initializeModels(ceremony.connection);
    if (!wantsNdjson(request)) {
      writeJson(response, 200, { ceremony }, corsHeaders());
      return true;
    }
    response.writeHead(200, {
      ...corsHeaders(),
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-cache, no-transform",
    });
    response.write(encodeNdjson(ceremony));
    if (isTerminalCeremony(ceremony)) {
      response.end();
      return true;
    }
    const unsubscribe = deps.subscriptionAuth.subscribe(
      auth.userId,
      ceremonyId,
      (updated) => {
        deps.initializeModels(updated.connection);
        response.write(encodeNdjson(updated));
        if (isTerminalCeremony(updated)) {
          unsubscribe();
          response.end();
        }
      },
    );
    response.once("close", unsubscribe);
    return true;
  }

  const subscriptionCodeMatch = url.pathname.match(
    /^\/connections\/subscription\/([^/]+)\/code$/,
  );
  if (request.method === "POST" && subscriptionCodeMatch) {
    const body = await readJsonBody<{ code?: unknown }>(request);
    if (typeof body.code !== "string") {
      throw new Error("Claude authorization code is required");
    }
    deps.subscriptionAuth.submitCode(
      auth.userId,
      decodeURIComponent(subscriptionCodeMatch[1]),
      body.code,
    );
    writeJson(response, 200, { submitted: true }, corsHeaders());
    return true;
  }

  const subscriptionCancelMatch = url.pathname.match(
    /^\/connections\/subscription\/([^/]+)\/cancel$/,
  );
  if (request.method === "POST" && subscriptionCancelMatch) {
    const cancelled = deps.subscriptionAuth.cancel(
      auth.userId,
      decodeURIComponent(subscriptionCancelMatch[1]),
    );
    writeJson(
      response,
      cancelled ? 200 : 409,
      cancelled
        ? { cancelled }
        : { error: "Subscription login is saving credentials" },
      corsHeaders(),
    );
    return true;
  }

  const connectionValidateMatch = url.pathname.match(
    /^\/connections\/([^/]+)\/validate$/,
  );
  if (request.method === "POST" && connectionValidateMatch) {
    const connectionId = decodeURIComponent(connectionValidateMatch[1]);
    const connection = await deps.connectionValidation.validate(
      auth.userId,
      connectionId,
    );
    writeJson(response, 200, { connection }, corsHeaders());
    return true;
  }

  const connectionModelsMatch = url.pathname.match(
    /^\/connections\/([^/]+)\/models$/,
  );
  if (request.method === "GET" && connectionModelsMatch) {
    const connectionId = decodeURIComponent(connectionModelsMatch[1]);
    const models = await deps.models.list({
      userId: auth.userId,
      connectionId,
    });
    writeJson(response, 200, { models }, corsHeaders());
    return true;
  }

  const connectionModelsRefreshMatch = url.pathname.match(
    /^\/connections\/([^/]+)\/models\/refresh$/,
  );
  if (request.method === "POST" && connectionModelsRefreshMatch) {
    const models = await deps.models.refresh({
      userId: auth.userId,
      connectionId: decodeURIComponent(connectionModelsRefreshMatch[1]),
    });
    writeJson(response, 200, { models }, corsHeaders());
    return true;
  }

  const connectionMatch = url.pathname.match(/^\/connections\/([^/]+)$/);
  if (request.method === "DELETE" && connectionMatch) {
    await deps.connections.revoke(
      auth.userId,
      decodeURIComponent(connectionMatch[1]),
    );
    writeJson(response, 200, { revoked: true }, corsHeaders());
    return true;
  }
  if (request.method === "GET" && connectionMatch) {
    const connection = await deps.connections.get(
      auth.userId,
      decodeURIComponent(connectionMatch[1]),
    );
    writeJson(response, 200, { connection }, corsHeaders());
    return true;
  }

  return false;
}
