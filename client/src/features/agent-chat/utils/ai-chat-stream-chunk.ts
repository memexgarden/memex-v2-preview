import type { AIChatStreamEvent } from "../logic/types";

/**
 * Normalizes streaming tokens into a plain text chunk.
 * Supports:
 * - string
 * - { type: 'content', content: string }
 */
export function normalizeStreamChunk(
  token: AIChatStreamEvent | string,
): string {
  if (token == null) return "";
  if (typeof token === "string") return token;
  if (token.type !== "content") return "";
  return token.content;
}
