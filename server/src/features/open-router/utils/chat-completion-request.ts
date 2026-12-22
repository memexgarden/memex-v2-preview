import type {
  OpenRouterChatOptions,
  OpenRouterMessage,
  OpenRouterProviderRouting,
} from "../types";

export type OpenRouterReasoningConfig = {
  enabled?: boolean;
  effort?: "none" | "low" | "medium" | "high";
  exclude?: boolean;
};

function modelRequiresReasoning(model: string): boolean {
  return model.trim().toLowerCase().startsWith("openai/gpt-oss");
}

function buildMinimumReasoningConfig(
  options: OpenRouterChatOptions,
): OpenRouterReasoningConfig {
  return {
    enabled: true,
    effort: options.reasoningEffort ?? "low",
  };
}

export function buildReasoningConfig(
  options: OpenRouterChatOptions,
  model: string,
  retryOptions?: {
    forceRequiredReasoning?: boolean;
  },
): OpenRouterReasoningConfig {
  if (options.reasoning) {
    return {
      enabled: true,
      ...(options.reasoningEffort ? { effort: options.reasoningEffort } : {}),
    };
  }

  if (retryOptions?.forceRequiredReasoning || modelRequiresReasoning(model)) {
    return buildMinimumReasoningConfig(options);
  }

  return { effort: "none", exclude: true };
}

export function buildChatCompletionBody(options: {
  model: string;
  messages: OpenRouterMessage[];
  provider?: OpenRouterProviderRouting;
  stream: boolean;
  reasoning: ReturnType<typeof buildReasoningConfig>;
  temperature?: number;
  topP?: number;
  seed?: number;
  maxTokens?: number;
  responseFormat?: OpenRouterChatOptions["responseFormat"];
}): Record<string, unknown> {
  return {
    model: options.model,
    messages: options.messages,
    ...(options.provider ? { provider: options.provider } : {}),
    stream: options.stream,
    reasoning: options.reasoning,
    ...(typeof options.temperature === "number"
      ? { temperature: options.temperature }
      : {}),
    ...(typeof options.topP === "number" ? { top_p: options.topP } : {}),
    ...(typeof options.seed === "number" ? { seed: options.seed } : {}),
    ...(typeof options.maxTokens === "number"
      ? { max_tokens: options.maxTokens }
      : {}),
    ...(options.responseFormat
      ? { response_format: options.responseFormat }
      : {}),
  };
}
