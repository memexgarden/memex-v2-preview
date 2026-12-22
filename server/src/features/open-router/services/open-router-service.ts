import { Effect } from "effect";
import type { MemexServicesCredential } from "@app/common/features/memex-services/contracts";
import type {
  OpenRouterModelCatalogEntry,
  OpenRouterModelSummary,
} from "@app/common/features/ai-chat/types";
import { createOpenRouterChatModelConfig } from "~/features/core/utils/open-router-model-config";
import type { TypeSafeQuestions } from "../../typesafe/services/types";
import type { MemexServicesOpenRouter } from "../../memex-services/utils/create-memex-services-client";
import {
  InvalidSearchRewriteResponseError,
  parseChatSearchNeedResponse,
  parseChatSearchPlannerResponse,
  parseSearchRewriteResponse,
} from "../utils/chat-response-parsers";
import {
  isOpenRouterModelsApiRecord,
  mapOpenRouterModelCatalogEntry,
} from "../utils/model-catalog-mapper";
import { postOpenRouter } from "../utils/post-open-router";
import { requestOpenRouterDecisions } from "../utils/request-decisions";
import { SEARCH_REWRITE_SYSTEM_PROMPT } from "../utils/search-rewrite-prompt";
import type {
  ChatSearchNeedDecision,
  OpenRouterBillingContext,
  OpenRouterChatOptions,
  OpenRouterChatServiceInterface,
  OpenRouterDecisionOptions,
  OpenRouterDecisionResult,
  OpenRouterMessage,
  OpenRouterProviderRouting,
  OpenRouterProxyChatOptions,
  OpenRouterUsageMetadata,
  SearchRewriteResult,
} from "../types";
import {
  QUERY_REWRITE_FALLBACK_MODEL,
  resolveQueryRewriteModel,
  SEARCH_REWRITE_SEED,
} from "../types";

import {
  createRequestAbortController,
  DEFAULT_OPEN_ROUTER_REQUEST_TIMEOUT_MS,
} from "../utils/request-abort-controller";
import {
  buildChatCompletionBody,
  buildReasoningConfig,
} from "../utils/chat-completion-request";
import {
  CHAT_SEARCH_NEED_SYSTEM_PROMPT,
  CHAT_SEARCH_PLANNER_SYSTEM_PROMPT,
} from "../utils/chat-search-prompts";
import { readChatStreamResponse } from "../utils/chat-stream-reader";
import { assertOpenRouterResponseOk } from "../utils/response-error";
import { shouldAttemptSearchRewriteFallback } from "../utils/search-rewrite-fallback";

export type {
  ChatSearchNeedDecision,
  OpenRouterBillingContext,
  OpenRouterBillingDispatch,
  OpenRouterChatBillingGateway,
  OpenRouterChatOptions,
  OpenRouterDecisionOptions,
  OpenRouterDecisionResult,
  OpenRouterEmbeddingDispatchResult,
  OpenRouterMessage,
  OpenRouterProviderRouting,
  OpenRouterProxyChatOptions,
  OpenRouterUsageMetadata,
  SearchRewriteFallbackInfo,
  SearchRewriteResult,
  StreamChatResult,
} from "../types";
export {
  QUERY_REWRITE_MODEL,
  QUERY_REWRITE_FALLBACK_MODEL,
  resolveQueryRewriteModel,
  SEARCH_REWRITE_PARSER_VERSION,
  SEARCH_REWRITE_PROMPT_VERSION,
  SEARCH_REWRITE_SCHEMA_VERSION,
  SEARCH_REWRITE_SEED,
} from "../types";
export { createOpenRouterChatModelConfig, InvalidSearchRewriteResponseError };

const QWEN_37_FLASH_MODEL = "qwen/qwen3.7-flash";
const CHAT_SEARCH_PLANNER_MODEL = QWEN_37_FLASH_MODEL;
const SEARCH_REWRITE_TIMEOUT_MS = 2_500;
const SEARCH_REWRITE_FALLBACK_TIMEOUT_MS = 1_500;

export class OpenRouterService implements OpenRouterChatServiceInterface {
  constructor(
    private config: {
      apiKey: string;
      chatCompletionsUrl?: string;
      decisionsUrl?: string;
      requestTimeoutMs?: number;
      queryRewriteModel?: string;
      /** Calls paid with Memex credits, for an instance without its own key. */
      memexServices?: MemexServicesOpenRouter;
    },
  ) {}

  hasApiKey(): boolean {
    return Boolean(this.config.apiKey);
  }

  supportsChat(): Effect.Effect<boolean, never> {
    return Effect.succeed(this.hasApiKey());
  }

  evaluateDecisions<const Q extends TypeSafeQuestions>(
    options: OpenRouterDecisionOptions<Q>,
  ): Effect.Effect<OpenRouterDecisionResult<Q>, unknown> {
    const { apiKey, memexServices, decisionsUrl, requestTimeoutMs } =
      this.config;
    return requestOpenRouterDecisions({
      options,
      apiKey: options.apiKey || apiKey,
      memexServices,
      decisionsUrl,
      requestTimeoutMs,
    });
  }

  private getChatCompletionsUrl(): string {
    return (
      this.config.chatCompletionsUrl ||
      "https://openrouter.ai/api/v1/chat/completions"
    );
  }

  async proxyChatCompletions(
    options: OpenRouterProxyChatOptions,
  ): Promise<Response> {
    const apiKey = options.apiKey || this.config.apiKey;
    if (!apiKey) {
      throw new Error("OpenRouter API key is required");
    }

    return fetch(this.getChatCompletionsUrl(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://memex.garden",
        "X-Title": "Memex",
      },
      body: JSON.stringify(options.body),
      signal: options.signal,
    });
  }

  private fetchChatCompletion(options: {
    apiKey?: string;
    model: string;
    messages: OpenRouterMessage[];
    headers: Record<string, string>;
    provider?: OpenRouterProviderRouting;
    stream: boolean;
    reasoning: ReturnType<typeof buildReasoningConfig>;
    temperature?: number;
    topP?: number;
    seed?: number;
    maxTokens?: number;
    responseFormat?: OpenRouterChatOptions["responseFormat"];
    signal?: AbortSignal;
    memexServicesCredential?: MemexServicesCredential | null;
  }): Effect.Effect<Response, unknown> {
    return postOpenRouter({
      memexServices: this.config.memexServices,
      memexServicesCredential: options.memexServicesCredential,
      url: this.getChatCompletionsUrl(),
      path: "v1/chat/completions",
      apiKey: options.apiKey,
      headers: options.headers,
      body: buildChatCompletionBody(options),
      signal: options.signal,
    });
  }

  chat(options: OpenRouterChatOptions): Effect.Effect<
    {
      content: string;
      usage?: OpenRouterUsageMetadata;
      reasoning?: boolean;
      providerGenerationId?: string;
      modelId?: string;
    },
    unknown
  > {
    const apiKey = options.apiKey || this.config.apiKey;
    const { messages, headers = {}, provider, signal, timeoutMs } = options;
    const effectiveTimeoutMs =
      timeoutMs ??
      this.config.requestTimeoutMs ??
      DEFAULT_OPEN_ROUTER_REQUEST_TIMEOUT_MS;
    const fetchChatCompletion = this.fetchChatCompletion.bind(this);

    return Effect.acquireUseRelease(
      Effect.sync(() =>
        createRequestAbortController(signal, effectiveTimeoutMs),
      ),
      (requestAbortController) =>
        Effect.gen(function* () {
          const modelId = options.model.primary;
          const response = yield* fetchChatCompletion({
            apiKey,
            model: modelId,
            messages,
            headers,
            provider,
            stream: false,
            reasoning: buildReasoningConfig(options, modelId),
            temperature: options.temperature,
            topP: options.topP,
            seed: options.seed,
            maxTokens: options.maxTokens,
            responseFormat: options.responseFormat,
            signal: requestAbortController.signal,
            memexServicesCredential: options.memexServicesCredential,
          });

          yield* Effect.tryPromise({
            try: () => assertOpenRouterResponseOk(response),
            catch: (error) => error,
          });

          const data = yield* Effect.tryPromise({
            try: () =>
              response.json() as Promise<{
                id?: string;
                model?: string;
                choices?: Array<{
                  message?: { content?: string };
                }>;
                usage?: OpenRouterUsageMetadata;
              }>,
            catch: (error) => error,
          });
          return {
            content: data.choices?.[0]?.message?.content || "",
            usage: data.usage,
            providerGenerationId: data.id,
            modelId: data.model,
          };
        }),
      (requestAbortController) =>
        Effect.sync(() => requestAbortController.cleanup()),
    );
  }

  async openChatStream(
    options: OpenRouterChatOptions,
  ): Promise<
    AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown>
  > {
    const apiKey = options.apiKey || this.config.apiKey;
    return this.openChatStreamWithFallback(options, apiKey);
  }

  async *streamChat(
    options: OpenRouterChatOptions,
  ): AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown> {
    const stream = await this.openChatStream(options);
    return yield* stream;
  }

  private async *openChatStreamWithFallback(
    options: OpenRouterChatOptions,
    apiKey: string | undefined,
  ): AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown> {
    if (!apiKey) {
      throw new Error("OpenRouter API key is required");
    }

    const { messages, headers = {}, provider, signal } = options;
    const response = await fetch(this.getChatCompletionsUrl(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://memex.garden",
        "X-Title": "Memex",
        ...headers,
      },
      body: JSON.stringify(
        buildChatCompletionBody({
          model: options.model.primary,
          messages,
          provider,
          stream: true,
          reasoning: buildReasoningConfig(options, options.model.primary),
          temperature: options.temperature,
          topP: options.topP,
          seed: options.seed,
          maxTokens: options.maxTokens,
          responseFormat: options.responseFormat,
        }),
      ),
      signal,
    });

    await assertOpenRouterResponseOk(response);

    if (!response.body) {
      throw new Error("No response body");
    }

    return yield* readChatStreamResponse(response.body);
  }

  evaluateChatSearchNeed(
    input: {
      question: string;
      recentMessages: Array<{ role: string; content: string }>;
      existingReferenceCount: number;
    },
    billingContext: OpenRouterBillingContext,
    memexServicesCredential?: MemexServicesCredential | null,
  ): Effect.Effect<ChatSearchNeedDecision, unknown> {
    return this.chat({
      model: createOpenRouterChatModelConfig(CHAT_SEARCH_PLANNER_MODEL),
      messages: [
        {
          role: "system",
          content: CHAT_SEARCH_NEED_SYSTEM_PROMPT,
        },
        {
          role: "user",
          content: JSON.stringify(input),
        },
      ],
      billingContext,
      memexServicesCredential,
    }).pipe(
      Effect.map(({ content }) => parseChatSearchNeedResponse(input, content)),
    );
  }

  planChatSearchQueries(
    query: string,
    billingContext: OpenRouterBillingContext,
    memexServicesCredential?: MemexServicesCredential | null,
  ): Effect.Effect<string[], unknown> {
    return this.chat({
      model: createOpenRouterChatModelConfig(CHAT_SEARCH_PLANNER_MODEL),
      messages: [
        {
          role: "system",
          content: CHAT_SEARCH_PLANNER_SYSTEM_PROMPT,
        },
        {
          role: "user",
          content: JSON.stringify({
            question: query,
          }),
        },
      ],
      billingContext,
      memexServicesCredential,
    }).pipe(
      Effect.map(({ content }) =>
        parseChatSearchPlannerResponse(query, content),
      ),
    );
  }

  async listModels(options?: {
    apiKey?: string;
    signal?: AbortSignal;
  }): Promise<OpenRouterModelSummary[]> {
    const catalogEntries = await this.listModelCatalogEntries(options);

    return catalogEntries
      .map(
        ({
          rawMetadata: _rawMetadata,
          provider: _provider,
          popularityRank: _popularityRank,
          ...model
        }) => model,
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async listModelCatalogEntries(options?: {
    apiKey?: string;
    signal?: AbortSignal;
    sort?: "most-popular" | "top-weekly";
  }): Promise<OpenRouterModelCatalogEntry[]> {
    const apiKey = options?.apiKey || this.config.apiKey;
    if (!apiKey) {
      throw new Error("OpenRouter API key is required");
    }

    const modelsUrl = new URL("https://openrouter.ai/api/v1/models");
    modelsUrl.searchParams.set("input_modalities", "text");
    modelsUrl.searchParams.set("output_modalities", "text");
    if (options?.sort) {
      modelsUrl.searchParams.set("sort", options.sort);
    }

    const response = await fetch(modelsUrl.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://memex.garden",
        "X-Title": "Memex",
      },
      signal: options?.signal,
    });

    await assertOpenRouterResponseOk(response);

    const payload = (await response.json()) as {
      data?: unknown[];
    };

    return (payload.data ?? [])
      .filter(isOpenRouterModelsApiRecord)
      .map(mapOpenRouterModelCatalogEntry);
  }

  rewriteSearchQuery(
    query: string,
    billingContext: OpenRouterBillingContext,
    memexServicesCredential?: MemexServicesCredential | null,
  ): Effect.Effect<SearchRewriteResult, unknown> {
    const primaryModel = resolveQueryRewriteModel(
      this.config.queryRewriteModel,
    );
    const messages: OpenRouterMessage[] = [
      {
        role: "system",
        content: SEARCH_REWRITE_SYSTEM_PROMPT,
      },
      {
        role: "user",
        content: JSON.stringify({
          query,
          currentDateUTC: new Date().toISOString().slice(0, 10),
        }),
      },
    ];

    const runPrimary = Effect.gen({ self: this }, function* () {
      const { content } = yield* this.chat({
        model: createOpenRouterChatModelConfig(primaryModel, {
          fallback: false,
        }),
        // No require_parameters: GPT-6 Luna's endpoints do not
        // advertise every parameter sent here, so requiring them
        // answers 404.
        provider: {
          allow_fallbacks: true,
          require_parameters: false,
          sort: "latency",
        },
        timeoutMs: SEARCH_REWRITE_TIMEOUT_MS,
        reasoning: false,
        disableFallback: true,
        temperature: 0,
        topP: 1,
        seed: SEARCH_REWRITE_SEED,
        maxTokens: 1200,
        responseFormat: { type: "json_object" },
        messages,
        billingContext,
        memexServicesCredential,
      });

      return yield* Effect.try({
        try: () => parseSearchRewriteResponse(query, content),
        catch: (error) => error,
      });
    });

    const runFallback = (primaryError: unknown) =>
      Effect.gen({ self: this }, function* () {
        // Set require_parameters to false to allow endpoints that do
        // not advertise reasoning or seed parameters. Keep reasoning
        // disabled where supported. Omit responseFormat because Gemini
        // Flash Lite stalls on minified JSON with its json_object decoder.
        const { content } = yield* this.chat({
          model: createOpenRouterChatModelConfig(QUERY_REWRITE_FALLBACK_MODEL, {
            fallback: false,
          }),
          provider: {
            allow_fallbacks: true,
            require_parameters: false,
            sort: "latency",
          },
          timeoutMs: SEARCH_REWRITE_FALLBACK_TIMEOUT_MS,
          reasoning: false,
          disableFallback: true,
          temperature: 0,
          topP: 1,
          seed: SEARCH_REWRITE_SEED,
          maxTokens: 1200,
          messages,
          billingContext,
          memexServicesCredential,
        });

        const parsed = yield* Effect.try({
          try: () => parseSearchRewriteResponse(query, content),
          catch: (error) => error,
        });
        return {
          ...parsed,
          fallback: {
            primaryModel,
            fallbackModel: QUERY_REWRITE_FALLBACK_MODEL,
            primaryError,
          },
        };
      }).pipe(
        Effect.mapError((fallbackError) => {
          const primaryMessage =
            primaryError instanceof Error
              ? primaryError.message
              : String(primaryError);
          const fallbackMessage =
            fallbackError instanceof Error
              ? fallbackError.message
              : String(fallbackError);
          return new Error(
            `Primary search rewrite (${primaryModel}) failed (${primaryMessage}); fallback (${QUERY_REWRITE_FALLBACK_MODEL}) failed (${fallbackMessage})`,
            { cause: fallbackError },
          );
        }),
      );

    return runPrimary.pipe(
      Effect.catch((primaryError) =>
        shouldAttemptSearchRewriteFallback(primaryError, primaryModel)
          ? runFallback(primaryError)
          : Effect.fail(primaryError),
      ),
    );
  }

  translateQuery(
    query: string,
    billingContext: OpenRouterBillingContext,
    memexServicesCredential?: MemexServicesCredential | null,
  ): Effect.Effect<string, unknown> {
    return this.chat({
      model: createOpenRouterChatModelConfig(
        resolveQueryRewriteModel(this.config.queryRewriteModel),
      ),
      messages: [
        {
          role: "system",
          content:
            'You are a search query optimizer. Extract the core keywords and entities from the query, removing conversational filler (e.g., "I am looking for", "find me", "searching for"). Keep the output concise and faithful to the original intent. Output ONLY the keywords. Do NOT include explanations, bolding, quotes, or any other formatting.',
        },
        {
          role: "user",
          content: `Query: ${query}\n\nKeywords:`,
        },
      ],
      billingContext,
      memexServicesCredential,
    }).pipe(Effect.map(({ content }) => content.trim()));
  }
}
