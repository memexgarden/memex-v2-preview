import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";

export type ConnectionProvider = AiRuntimeProvider | "openrouter";

export const PROVIDER_LABELS: Record<ConnectionProvider, string> = {
  codex: "ChatGPT",
  claude: "Claude",
  grok: "Grok",
  muse: "Muse Code",
  kimi: "Kimi",
  qwen: "Qwen",
  openrouter: "OpenRouter",
};

function isReachabilityError(message: string): boolean {
  return /could not reach memex|failed to fetch|network request failed|network connection|internet connection/i.test(
    message,
  );
}

function isRejectedApiKeyError(error: unknown, message: string): boolean {
  const errorCode =
    error && typeof error === "object" && "errorCode" in error
      ? (error as { errorCode?: unknown }).errorCode
      : undefined;
  return (
    errorCode === "provider_key_invalid" ||
    /rejected the (?:supplied|provided) (?:api )?key/i.test(message)
  );
}

export function formatProviderConnectionError(
  provider: ConnectionProvider,
  error: unknown,
  fallback: string,
): { message: string; shouldCapture: boolean } {
  const label = PROVIDER_LABELS[provider];
  const rawMessage = error instanceof Error ? error.message : String(error);

  if (isRejectedApiKeyError(error, rawMessage)) {
    return {
      message: `${label} rejected this API key. Check the key and try again.`,
      shouldCapture: false,
    };
  }

  if (isReachabilityError(rawMessage)) {
    return {
      message:
        "Could not reach Memex. Check your internet connection and try again.",
      shouldCapture: false,
    };
  }

  return {
    message: fallback,
    shouldCapture: true,
  };
}
