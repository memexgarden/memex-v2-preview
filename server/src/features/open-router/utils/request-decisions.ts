import { Effect } from "effect";
import { parseTypeSafeResponse } from "../../typesafe/services/evaluation/types";
import type { TypeSafeQuestions } from "../../typesafe/services/types";
import type { MemexServicesOpenRouter } from "../../memex-services/utils/create-memex-services-client";
import type {
  OpenRouterDecisionOptions,
  OpenRouterDecisionResult,
} from "../types";
import { OpenRouterApiError } from "../types";
import { postOpenRouter } from "./post-open-router";
import { createRequestAbortController } from "./request-abort-controller";

export function requestOpenRouterDecisions<
  const Q extends TypeSafeQuestions,
>(params: {
  options: OpenRouterDecisionOptions<Q>;
  apiKey: string;
  decisionsUrl?: string;
  requestTimeoutMs?: number;
  memexServices?: MemexServicesOpenRouter;
}): Effect.Effect<OpenRouterDecisionResult<Q>, unknown> {
  const { options, apiKey, memexServices, decisionsUrl, requestTimeoutMs } =
    params;
  return Effect.acquireUseRelease(
    Effect.sync(() =>
      createRequestAbortController(
        options.signal,
        options.timeoutMs ?? requestTimeoutMs,
      ),
    ),
    (request) =>
      Effect.gen(function* () {
        const response = yield* postOpenRouter({
          memexServices,
          memexServicesCredential: options.memexServicesCredential,
          url: decisionsUrl || "https://openrouter.ai/api/alpha/decisions",
          path: "alpha/decisions",
          apiKey,
          body: {
            model: options.model,
            state: options.state,
            questions: options.questions,
          },
          signal: request.signal,
        });
        if (!response.ok) {
          if (response.body) {
            yield* Effect.tryPromise({
              try: () => response.body!.cancel(),
              catch: (error) => error,
            });
          }
          return yield* Effect.fail(
            new OpenRouterApiError(
              `OpenRouter decision failed (HTTP ${response.status})`,
              response.status,
              "",
            ),
          );
        }
        const payload: unknown = yield* Effect.tryPromise({
          try: () => response.json(),
          catch: (error) => error,
        });
        yield* Effect.try({
          try: () => request.signal.throwIfAborted(),
          catch: (error) => error,
        });
        const metadata = payload as {
          id?: unknown;
          model?: unknown;
          answers?: unknown;
          usage?: {
            input_tokens?: unknown;
            output_tokens?: unknown;
            prompt_tokens?: unknown;
            completion_tokens?: unknown;
          };
        };
        const inputTokens =
          metadata.usage?.prompt_tokens ?? metadata.usage?.input_tokens;
        const outputTokens =
          metadata.usage?.completion_tokens ?? metadata.usage?.output_tokens;
        const evaluation = yield* Effect.try({
          try: () =>
            parseTypeSafeResponse(
              {
                ...metadata,
                usage: {
                  input_tokens: inputTokens,
                  output_tokens: outputTokens,
                },
              },
              options.questions,
            ),
          catch: (error) => error,
        });
        const usage =
          typeof inputTokens === "number" && typeof outputTokens === "number"
            ? {
                prompt_tokens: inputTokens,
                completion_tokens: outputTokens,
                total_tokens: inputTokens + outputTokens,
              }
            : undefined;
        return {
          evaluation,
          usage,
          providerGenerationId:
            typeof metadata.id === "string" ? metadata.id : undefined,
        };
      }),
    (request) => Effect.sync(() => request.cleanup()),
  );
}
