import { Effect } from "effect";
import type { OpenRouterBillingCredential } from "@app/common/features/ai-runtime/types";
import type { AiRuntimeConnection, AiRuntimeProvider } from "../../core/types";
import { attempt } from "../../core/utils/attempt";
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
    list(params: {
      userId: string;
      connectionId: string;
    }): Effect.Effect<unknown, unknown>;
    refresh(params: {
      userId: string;
      connectionId: string;
    }): Effect.Effect<unknown, unknown>;
  };
  /** Starts the first model discovery of a new connection. */
  initializeModels(connection?: AiRuntimeConnection): void;
}

function isProvider(value: unknown): value is AiRuntimeProvider {
  return AI_RUNTIME_PROVIDERS.includes(value as AiRuntimeProvider);
}

/**
 * Gives a synchronous call no asynchronous step. A login that ends between the
 * read of its state and the subscription would leave its stream open.
 */
function now<Result>(work: () => Result): Effect.Effect<Result, unknown> {
  return Effect.try({ try: work, catch: (error) => error });
}

function decodeId(match: RegExpMatchArray): Effect.Effect<string, unknown> {
  return now(() => decodeURIComponent(match[1]));
}

/**
 * Answers the `/connections/…` routes. Returns false for another path. A client
 * that leaves ends the reads. An accepted command is uninterruptible.
 */
export function handleConnectionRequest(
  deps: ConnectionRouteDeps,
  { request, response, url, auth }: AuthenticatedRequest,
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    if (request.method === "POST" && url.pathname === "/connections/api-key") {
      const body = yield* attempt(() =>
        readJsonBody<{
          provider?: unknown;
          apiKey?: string;
          label?: string;
          billingCredential?: OpenRouterBillingCredential;
        }>(request),
      );
      const { provider } = body;
      const apiKey = body.apiKey?.trim();
      if (!isProvider(provider) || !apiKey) {
        return yield* Effect.fail(
          new Error("provider and apiKey are required"),
        );
      }
      // Only billing can supply the independently encrypted billing copy.
      if (provider === "openrouter" && !auth.isServiceAuthenticated) {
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
      const { connection, created } = yield* Effect.uninterruptible(
        deps.connections.connectApiKey({
          userId: auth.userId,
          provider,
          apiKey,
          label: body.label,
          billingCredential: body.billingCredential,
        }),
      );
      writeJson(response, created ? 201 : 200, { connection }, corsHeaders());
      return true;
    }

    if (
      request.method === "POST" &&
      url.pathname === "/connections/subscription/start"
    ) {
      const body = yield* attempt(() =>
        readJsonBody<{
          provider?: unknown;
          label?: string;
        }>(request),
      );
      const { provider } = body;
      if (!isProvider(provider))
        return yield* Effect.fail(new Error("provider is required"));
      if (!aiRuntimeProviderSupportsSubscription(provider)) {
        return yield* Effect.fail(
          new Error(`${provider} does not support subscription login`),
        );
      }
      const ceremony = yield* Effect.uninterruptible(
        attempt(() =>
          deps.subscriptionAuth.start({
            userId: auth.userId,
            provider,
            displayName: body.label?.trim() || `${provider} subscription`,
          }),
        ),
      );
      writeJson(response, 202, { ceremony }, corsHeaders());
      return true;
    }

    const subscriptionMatch = url.pathname.match(
      /^\/connections\/subscription\/([^/]+)$/,
    );
    if (request.method === "GET" && subscriptionMatch) {
      const ceremonyId = yield* decodeId(subscriptionMatch);
      const ceremony = yield* now(() =>
        deps.subscriptionAuth.get(auth.userId, ceremonyId),
      );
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
      const body = yield* attempt(() =>
        readJsonBody<{ code?: unknown }>(request),
      );
      const { code } = body;
      if (typeof code !== "string") {
        return yield* Effect.fail(
          new Error("Claude authorization code is required"),
        );
      }
      yield* now(() =>
        deps.subscriptionAuth.submitCode(
          auth.userId,
          decodeURIComponent(subscriptionCodeMatch[1]),
          code,
        ),
      );
      writeJson(response, 200, { submitted: true }, corsHeaders());
      return true;
    }

    const subscriptionCancelMatch = url.pathname.match(
      /^\/connections\/subscription\/([^/]+)\/cancel$/,
    );
    if (request.method === "POST" && subscriptionCancelMatch) {
      const cancelled = yield* now(() =>
        deps.subscriptionAuth.cancel(
          auth.userId,
          decodeURIComponent(subscriptionCancelMatch[1]),
        ),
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
      const connectionId = yield* decodeId(connectionValidateMatch);
      const connection = yield* deps.connectionValidation.validate(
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
      const connectionId = yield* decodeId(connectionModelsMatch);
      const models = yield* deps.models.list({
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
      const models = yield* deps.models.refresh({
        userId: auth.userId,
        connectionId: yield* decodeId(connectionModelsRefreshMatch),
      });
      writeJson(response, 200, { models }, corsHeaders());
      return true;
    }

    const connectionMatch = url.pathname.match(/^\/connections\/([^/]+)$/);
    if (request.method === "DELETE" && connectionMatch) {
      const connectionId = yield* decodeId(connectionMatch);
      yield* Effect.uninterruptible(
        deps.connections.revoke(auth.userId, connectionId),
      );
      writeJson(response, 200, { revoked: true }, corsHeaders());
      return true;
    }
    if (request.method === "GET" && connectionMatch) {
      const connection = yield* deps.connections.get(
        auth.userId,
        yield* decodeId(connectionMatch),
      );
      writeJson(response, 200, { connection }, corsHeaders());
      return true;
    }

    return false;
  });
}
