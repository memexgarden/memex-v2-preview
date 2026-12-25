import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  BackendServicesModules,
  BackendStorageModules,
} from "../../core/types";
import { closeUnreadBody } from "../../core/utils/close-unread-body";
import {
  AiProviderGatewayError,
  CUSTOM_MODEL_KEY_REQUIRED_MESSAGE,
  parseAiProviderGatewayRequestContext,
} from "../utils/provider-gateway-contract";
import type { ChatCompletionBody } from "../types";

const MAX_GATEWAY_OUTPUT_TOKENS = 16_384;

type AiProviderGatewayLogicDeps = {
  storage: Pick<BackendStorageModules, "openRouterCredentials">;
  services: Pick<BackendServicesModules, "openRouter">;
};

export class AiProviderGatewayLogic extends Logic<
  AiProviderGatewayLogicDeps,
  Record<string, never>
> {
  constructor(deps: AiProviderGatewayLogicDeps) {
    super({ deps, initialState: {} });
  }

  dispatch({
    body,
    headers,
    signal,
  }: {
    body: ChatCompletionBody;
    headers: Headers;
    signal: AbortSignal;
  }): Effect.Effect<Response, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { modelSelection, userId } = yield* Effect.try({
        try: () =>
          parseAiProviderGatewayRequestContext({
            headers,
            requestedModelId: body.model,
          }),
        catch: (error) => error,
      });
      const credentials = this.deps.storage.openRouterCredentials;
      const credential =
        modelSelection?.kind === "custom" && userId
          ? yield* this.resolveCredential(userId)
          : undefined;
      const { openRouter } = this.deps.services;
      if (!openRouter.proxyChatCompletions) {
        return yield* Effect.fail(
          new Error(
            "The configured OpenRouter service does not support gateway proxying",
          ),
        );
      }
      const response = yield* openRouter.proxyChatCompletions({
        body,
        apiKey: credential?.apiKey,
        signal,
      });
      // A 403 is a content-filter block, so it passes through like other errors.
      if (credential && userId && [401, 402].includes(response.status)) {
        yield* closeUnreadBody(response);
        if (response.status !== 402) {
          yield* Effect.tryPromise({
            try: () =>
              credentials.markCredentialInvalid({
                userId,
                credentialIv: credential.credentialIv,
              }),
            catch: (error) => error,
          }).pipe(Effect.uninterruptible);
        }
        return yield* Effect.fail(
          new AiProviderGatewayError(
            "provider_key_invalid",
            "OpenRouter rejected the configured key",
          ),
        );
      }
      const responseHeaders = new Headers(response.headers);
      responseHeaders.delete("content-encoding");
      responseHeaders.delete("content-length");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      });
    });
  }

  private resolveCredential(
    userId: string,
  ): Effect.Effect<{ apiKey: string; credentialIv: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { status, apiKey, credentialIv } = yield* Effect.tryPromise({
        try: () =>
          this.deps.storage.openRouterCredentials.getCredentialForDispatch(
            userId,
          ),
        catch: (error) => error,
      });
      if (!status.valid) {
        return yield* Effect.fail(
          new AiProviderGatewayError(
            status.configured ? "provider_key_invalid" : "provider_key_missing",
            status.configured
              ? "The configured OpenRouter key is invalid"
              : CUSTOM_MODEL_KEY_REQUIRED_MESSAGE,
          ),
        );
      }
      if (!apiKey || !credentialIv) {
        return yield* Effect.fail(
          new AiProviderGatewayError(
            "provider_key_invalid",
            "The configured OpenRouter key could not be decrypted",
          ),
        );
      }
      return { apiKey, credentialIv };
    });
  }
}

export function normalizeGatewayChatCompletionBody(
  value: unknown,
): ChatCompletionBody {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected an OpenAI chat-completions request body");
  const body = { ...(value as Record<string, unknown>) };
  const model = typeof body.model === "string" ? body.model.trim() : "";
  if (!model) throw new Error("A model is required");
  if (!Array.isArray(body.messages))
    throw new Error("messages must be an array");
  for (const field of ["max_tokens", "max_completion_tokens"] as const) {
    const tokenCount = body[field];
    if (typeof tokenCount === "number" && Number.isFinite(tokenCount))
      body[field] = Math.min(
        MAX_GATEWAY_OUTPUT_TOKENS,
        Math.max(1, Math.floor(tokenCount)),
      );
  }
  if (
    typeof body.max_tokens !== "number" &&
    typeof body.max_completion_tokens !== "number"
  )
    body.max_tokens = MAX_GATEWAY_OUTPUT_TOKENS;
  body.model = model;
  return body as ChatCompletionBody;
}
