import { OpenRouterApiError, type OpenRouterUsageMetadata } from "../types";
import {
  getOpenRouterErrorMessage,
  type OpenRouterErrorPayload,
} from "./response-error";

type OpenRouterChatStreamPayload = OpenRouterErrorPayload & {
  id?: string;
  model?: string;
  choices?: Array<{
    delta?: {
      content?: unknown;
      refusal?: unknown;
    };
    message?: {
      content?: unknown;
    };
  }>;
  usage?: OpenRouterUsageMetadata;
};

function extractOpenRouterTextContent(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (!Array.isArray(value)) {
    return "";
  }

  return value
    .map((part) => {
      if (typeof part === "string") {
        return part;
      }

      if (!part || typeof part !== "object") {
        return "";
      }

      const record = part as Record<string, unknown>;
      if (typeof record.text === "string") {
        return record.text;
      }

      if (typeof record.content === "string") {
        return record.content;
      }

      return "";
    })
    .join("");
}

export async function* readChatStreamResponse(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let usage: OpenRouterUsageMetadata | undefined;
  let providerGenerationId: string | undefined;
  let modelId: string | undefined;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          const dataStr = line.slice(6).trim();
          if (dataStr === "[DONE]") continue;

          try {
            const data = JSON.parse(dataStr) as OpenRouterChatStreamPayload;
            if (data.error || data.message) {
              const body = JSON.stringify(data);
              throw new OpenRouterApiError(
                getOpenRouterErrorMessage(body),
                200,
                body,
              );
            }

            const choice = data.choices?.[0];
            providerGenerationId = data.id ?? providerGenerationId;
            modelId = data.model ?? modelId;
            const content =
              extractOpenRouterTextContent(choice?.delta?.content) ||
              extractOpenRouterTextContent(choice?.message?.content) ||
              extractOpenRouterTextContent(choice?.delta?.refusal);
            if (content.length > 0) {
              yield content;
            }

            if (data.usage) {
              usage = {
                ...data.usage,
                ...(providerGenerationId
                  ? {
                      provider_generation_id: providerGenerationId,
                    }
                  : {}),
                ...(modelId ? { model_id: modelId } : {}),
              };
            }
          } catch (e) {
            if (e instanceof OpenRouterApiError) {
              throw e;
            }
            // ignore invalid lines
          }
        }
      }
    }
  } finally {
    // Ends the paid answer when the caller leaves or a frame reports an error.
    // A cancel after the end does nothing, and one after a broken connection
    // only repeats its error.
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  return usage;
}
