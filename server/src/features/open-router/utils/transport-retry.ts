import { OpenRouterApiError } from "../types";

export const OPENROUTER_CHAT_TRANSPORT_MAX_ATTEMPTS = 3;

export function isTransientTransportError(error: unknown): boolean {
  if (!(error instanceof Error) || error.name === "AbortError") {
    return false;
  }
  if (error instanceof OpenRouterApiError) {
    return false;
  }
  if (error instanceof TypeError && error.message.includes("fetch failed")) {
    return true;
  }
  const record = error as {
    code?: unknown;
    cause?: unknown;
    errors?: unknown;
  };
  const transientCodes = new Set([
    "ETIMEDOUT",
    "ECONNRESET",
    "ECONNREFUSED",
    "EAI_AGAIN",
    "ENETUNREACH",
    "EHOSTUNREACH",
  ]);
  if (typeof record.code === "string" && transientCodes.has(record.code)) {
    return true;
  }
  return (
    isTransientTransportError(record.cause) ||
    (Array.isArray(record.errors) &&
      record.errors.some(isTransientTransportError))
  );
}
