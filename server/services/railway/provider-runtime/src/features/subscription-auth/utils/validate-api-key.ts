import { Effect, Result } from "effect";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";
import {
  type CompatibleApiProvider,
  isCompatibleApiProvider,
  parseCompatibleApiKeyCredential,
  PROVIDER_API_BASE_URLS,
  serializeCompatibleApiKeyCredential,
} from "../../core/utils/api-key-credential";
import { attempt } from "../../core/utils/attempt";
import { OPENROUTER_API_BASE_URL } from "../types";

// The limit that the subscription check of the same connections uses.
const KEY_CHECK_TIMEOUT_MS = 15_000;

class ApiKeyRejectedError extends Error {
  constructor(provider: AiRuntimeProvider) {
    super(`${provider} rejected the supplied API key`);
    this.name = "ApiKeyRejectedError";
  }
}

/**
 * Returns the credential to store. Fails with a rejection only when the
 * provider refuses the key or no request can carry it, because a rejection
 * invalidates a saved connection.
 */
export function validateApiKey(
  provider: AiRuntimeProvider,
  apiKey: string,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    if (isCompatibleApiProvider(provider)) {
      if (apiKey.trimStart().startsWith("{")) {
        const credential = yield* Effect.try({
          try: () => parseCompatibleApiKeyCredential(provider, apiKey),
          catch: (error) => error,
        });
        yield* validateCompatibleApiEndpoint(provider, credential);
        return serializeCompatibleApiKeyCredential(credential);
      }
      const baseUrl = yield* findCompatibleApiBaseUrl(provider, apiKey);
      return serializeCompatibleApiKeyCredential({ apiKey, baseUrl });
    }
    const endpoint =
      provider === "openrouter"
        ? // The models listing is public; only the key endpoint rejects bad keys.
          `${OPENROUTER_API_BASE_URL}/key`
        : provider === "codex"
          ? "https://api.openai.com/v1/models"
          : provider === "claude"
            ? "https://api.anthropic.com/v1/models?limit=1"
            : provider === "muse"
              ? "https://api.meta.ai/v1/models"
              : "https://api.x.ai/v1/models";
    yield* checkKey(provider, endpoint, {
      redirect: "error",
      headers:
        provider === "claude"
          ? {
              "x-api-key": apiKey,
              "anthropic-version": "2023-06-01",
            }
          : { Authorization: `Bearer ${apiKey}` },
    });
    return apiKey;
  });
}

/** A key works in one region only, so each region gets the question. */
function findCompatibleApiBaseUrl(
  provider: CompatibleApiProvider,
  apiKey: string,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    let failure: unknown = new ApiKeyRejectedError(provider);
    for (const baseUrl of PROVIDER_API_BASE_URLS[provider]) {
      const checked = yield* Effect.result(
        validateCompatibleApiEndpoint(provider, { apiKey, baseUrl }),
      );
      if (Result.isSuccess(checked)) return baseUrl;
      // The key can belong to the region that did not answer.
      if (!(checked.failure instanceof ApiKeyRejectedError)) {
        failure = checked.failure;
      }
    }
    return yield* Effect.fail(failure);
  });
}

function validateCompatibleApiEndpoint(
  provider: CompatibleApiProvider,
  credential: { apiKey: string; baseUrl: string },
): Effect.Effect<void, unknown> {
  return checkKey(provider, `${credential.baseUrl}/models`, {
    headers: { Authorization: `Bearer ${credential.apiKey}` },
  });
}

function checkKey(
  provider: AiRuntimeProvider,
  url: string,
  init: { headers: Record<string, string>; redirect?: RequestRedirect },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    // A key that no header can carry is wrong. The provider is not at fault.
    const headers = yield* Effect.try({
      try: () => new Headers(init.headers),
      catch: () => new ApiKeyRejectedError(provider),
    });
    const status = yield* attempt(async (signal) => {
      const response = await fetch(url, {
        ...init,
        headers,
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS),
        ]),
      });
      await response.body?.cancel();
      return response.status;
    });
    yield* requireAcceptedKey(provider, status);
  });
}

function requireAcceptedKey(
  provider: AiRuntimeProvider,
  status: number,
): Effect.Effect<void, Error> {
  if (status >= 200 && status < 300) return Effect.void;
  if (provider === "openrouter") {
    // Only an authentication rejection should invalidate the billing key.
    return Effect.fail(
      status === 401 || status === 403
        ? new ApiKeyRejectedError(provider)
        : new Error(`OpenRouter key validation failed (${status})`),
    );
  }
  // A busy or failing provider says nothing about the key.
  return Effect.fail(
    status === 408 || status === 429 || status >= 500
      ? new Error(`${provider} key validation failed (${status})`)
      : new ApiKeyRejectedError(provider),
  );
}
