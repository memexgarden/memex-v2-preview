import type { AiExecution } from "../../core/types";

const CHAT_THREAD_TITLE_MAX_LENGTH = 72;
// A new chat is titled after its first prompt, as the agent runtime did.
export function getChatThreadTitleFromInput(
  input: AiExecution["request"]["input"],
): string | undefined {
  if (input.type !== "text") return undefined;
  const prompt = input.text.replace(/\s+/g, " ").trim();
  if (!prompt) return undefined;
  return prompt.length > CHAT_THREAD_TITLE_MAX_LENGTH
    ? `${prompt.slice(0, CHAT_THREAD_TITLE_MAX_LENGTH)}...`
    : prompt;
}
