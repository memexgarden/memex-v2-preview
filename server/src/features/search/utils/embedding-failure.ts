import type { EmbeddingFailureReason } from "@app/common/features/search/search-warnings";
import { MemexServicesError } from "../../memex-services/types";

export const isMissingOpenRouterConfigError = (error: unknown): boolean =>
  error instanceof Error &&
  error.message.includes("OpenRouter API key is required");

/** Why a search runs without embeddings; only 'generation_failed' is a fault. */
export function getEmbeddingFailureReason(
  error: unknown,
): EmbeddingFailureReason {
  const memexServicesErrorCode =
    error instanceof MemexServicesError ? error.errorCode : null;
  if (memexServicesErrorCode === "MEMEX_SERVICES_INSUFFICIENT_CREDITS") {
    return "memex_credits_exhausted";
  }
  return isMissingOpenRouterConfigError(error) ||
    memexServicesErrorCode === "MEMEX_SERVICES_NOT_CONNECTED"
    ? "missing_openrouter_config"
    : "generation_failed";
}
