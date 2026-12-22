import { createProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/types";
import {
  getChatMessageMemexMetadata,
  type ChatMessageEntity,
  type ChatMessageRole,
  type ChatMessageType,
  type ChatThreadAgentState,
  type ChatThreadEntity,
  type ContentEntity,
} from "@app/common/features/page-interactions/types";
import type {
  AgentSource,
  AgentSourceAnnotation,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/cloud-functions/types";
import type {
  ChatThreadHistoryItem,
  ChatThreadQueryOptions,
} from "@app/common/features/ai-chat/storage/types";
import type { AIThinkingLevel } from "@app/common/features/prompt-templates/storage/types";
import type { AIModelSelection } from "@app/common/features/entitlements/types";
import type { JSONContent } from "@app/common/types/tiptap-json-content";
import type { CommonJson } from "@app/common/storage/database-client-types";

export { getChatMessageMemexMetadata };

export function createChatThreadAgentState(
  revision: number = 0,
): ChatThreadAgentState {
  return {
    revision,
  };
}

export function isChatMessageConversationVisible(
  message: ChatMessageEntity,
): boolean {
  if (message.role !== "user" && message.role !== "assistant") {
    return false;
  }

  if (
    message.type === "tool-call" ||
    message.type === "reasoning" ||
    message.type === "signal"
  ) {
    return false;
  }

  if (!message.content.parts.some((part) => part.type === "text")) {
    return false;
  }

  return getChatMessageMemexMetadata(message)?.visibility !== "internal";
}

interface TextContentPart {
  type: "text";
  text: string;
}

interface ImageUrlContentPart {
  type: "image_url";
  image_url: {
    url: string;
  };
}

interface FileContentPart {
  type: "file";
  file: {
    filename: string;
    file_data: string; // Can be URL or base64 data URL for PDFs
  };
}

export type OpenRouterContentPart =
  TextContentPart | ImageUrlContentPart | FileContentPart;

export interface AIChatSelectedModel {
  id: string;
  provider?: string;
  name?: string;
  contextWindowTokens?: number;
  inputPricePerMillion?: number;
  outputPricePerMillion?: number;
  supportsThinking?: boolean;
  /** Reasoning levels the model accepts; absent when unknown. */
  thinkingLevels?: AIThinkingLevel[];
  /** Whether the model has a fast mode (`metadata.supportsFastMode`). */
  supportsFastMode?: boolean;
}

const AI_CHAT_MODEL_SPEEDS = ["standard", "fast"] as const;
export type AIChatModelSpeed = (typeof AI_CHAT_MODEL_SPEEDS)[number];

export interface OpenRouterApiKeyStatus {
  valid: boolean;
  maskedKey: string | null;
  validatedAt?: number;
  invalidatedAt?: number;
  errorMessage?: string;
}

export type AIChatSelectedModelsMode = "default" | "custom";

export interface OpenRouterModelSummary extends AIChatSelectedModel {
  provider?: string;
  name: string;
  inputPricePerMillion: number;
  outputPricePerMillion: number;
  supportsThinking?: boolean;
  supportsTools?: boolean;
  inputModalities?: string[];
  outputModalities?: string[];
  releaseDateUnixSeconds?: number;
  benchmarkElo?: number;
  popularityRank?: number;
  refreshedAt?: string;
}

export interface OpenRouterModelCatalogEntry extends OpenRouterModelSummary {
  provider: string;
  rawMetadata: Record<string, unknown>;
}

export interface OpenRouterMessage {
  role: "user" | "assistant" | "system";
  content: string | OpenRouterContentPart[];
}

type AIChatNonStreamingPurpose = "chat" | "thread-title";

export interface AIChatNonStreamingOptions {
  userActionId: string;
  modelSelection: AIModelSelection;
  thinkingLevel?: AIThinkingLevel;
  purpose?: AIChatNonStreamingPurpose;
}

export type AIChatThreadSaveInput = ChatThreadEntity & {
  referenceContentIds?: string[];
};

export type AIChatRelationshipRow = {
  source_id: string;
  target_id: string;
  relationship_type: "reference" | "selector" | "chunks";
};

/** The chat Storage methods that other features may select. */
export interface AIChatStorageInterface {
  persistThreadState(params: {
    userId: string;
    threadId: string;
    metadata: CommonJson;
    expectedRevision: number;
    createdAt: string;
    idempotencyKey: string;
  }): Promise<void>;
  persistThreadMessages(params: {
    userId: string;
    threadId: string;
    messages: CommonJson;
  }): Promise<void>;
  clearThreadRelationships(threadId: string): Promise<void>;
  upsertSummarySelector(params: {
    id: string;
    userId: string;
    externalId: string;
    quote: string;
    createdAt: string;
    updatedAt: string;
  }): Promise<void>;
  upsertUserContentEntityLink(params: {
    id: string;
    userId: string;
    createdAt: string;
  }): Promise<void>;
  upsertRelationships(rows: AIChatRelationshipRow[]): Promise<void>;
  getContentEntitiesByAnyIds(
    userId: string,
    ids: string[],
  ): Promise<ContentEntity[]>;
  resolveContentEntityId(id: string): Promise<string | null>;
  getThreads(
    query: string,
    options?: ChatThreadQueryOptions | null,
    requestOptions?: { signal?: AbortSignal },
  ): Promise<ChatThreadHistoryItem[]>;
  mapSearchResultsToThreadHistory(results: unknown[]): ChatThreadHistoryItem[];
  getReferencingThreadIds(
    userId: string,
    referenceContentEntityId: string,
    requestOptions?: { signal?: AbortSignal },
  ): Promise<string[]>;
  getThreadEntityForUser(
    userId: string,
    threadId: string,
  ): Promise<ChatThreadEntity | null>;
  getThreadReferencesForUser(params: {
    userId: string;
    threadId: string;
  }): Promise<ContentEntity[]>;
  getThreadSummarySelectorIds(params: {
    userId: string;
    threadId: string;
  }): Promise<string[]>;
  deleteUserLibraryLinksForContentIds(params: {
    userId: string;
    contentIds: string[];
  }): Promise<void>;
  deleteRelationshipsBySourceIds(sourceIds: string[]): Promise<void>;
  deleteRelationshipsByTargetIds(targetIds: string[]): Promise<void>;
  deleteSummarySelectors(params: {
    userId: string;
    selectorIds: string[];
  }): Promise<void>;
  deleteThreadEntity(params: {
    userId: string;
    threadId: string;
  }): Promise<void>;
}

export interface ProviderOwnedChatSourcePreparationInput {
  preparationId: string;
  selectedContentIds: string[];
  selectedUnsavedReferenceIds: string[];
  unsavedReferences: SaveContentUnsavedReference[];
  sourceUrls?: string[];
}

export interface ProviderOwnedChatSourcePreparationOutput {
  contentEntityIds: string[];
  contentEntities: ContentEntity[];
  contentProcessingRequestIds: string[];
  hydratedReferenceIdMap: Record<string, string>;
  // Saved passages (selectors) the message refers to; the chat keeps them as
  // its references next to their pages.
  selectorContentEntityIds: string[];
  sources: AgentSource[];
  annotations: AgentSourceAnnotation[];
}

export const DEFAULT_AI_CHAT_SELECTED_MODEL_IDS = [
  "openai/gpt-5.6-sol",
  "openai/gpt-5.5",
  "anthropic/claude-opus-4.8",
  "z-ai/glm-5.2",
  "x-ai/grok-4.5",
  "anthropic/claude-sonnet-5",
  "openai/gpt-5.4-mini",
  "qwen/qwen3.6-35b-a3b",
  "qwen/qwen3.6-flash",
  "deepseek/deepseek-v4-flash",
];

export function normalizeAIChatSelectedModelsMode(params: {
  storedConfig:
    { selectedModels?: unknown; selectedModelsMode?: unknown } | undefined;
}): AIChatSelectedModelsMode {
  if (params.storedConfig?.selectedModelsMode === "custom") {
    return "custom";
  }

  if (params.storedConfig?.selectedModelsMode === "default") {
    return "default";
  }

  return Array.isArray(params.storedConfig?.selectedModels) &&
    params.storedConfig.selectedModels.length > 0
    ? "custom"
    : "default";
}

/**
 * The favourite model selection values, in order. Settings stored before
 * favourites existed turn their custom OpenRouter shortlist into favourites
 * once; the next settings write stores the result.
 */
export function normalizeAIChatFavoriteModelIds(params: {
  storedFavoriteModelIds: unknown;
  selectedModels: AIChatSelectedModel[];
  selectedModelsMode: AIChatSelectedModelsMode;
}): string[] {
  const ids = Array.isArray(params.storedFavoriteModelIds)
    ? params.storedFavoriteModelIds.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0,
      )
    : params.selectedModelsMode === "custom"
      ? params.selectedModels.map(({ id }) =>
          createProviderRuntimeModelSelectionValue("openrouter", id),
        )
      : [];
  return Array.from(new Set(ids));
}

export function normalizeAIChatModelSpeed(
  value: unknown,
): AIChatModelSpeed | null {
  return value === "standard" || value === "fast" ? value : null;
}

// Change this value to update the model locked for trial AI-chat users.
const AI_CHAT_TRIAL_DEFAULT_MODEL_ID = "deepseek/deepseek-v4-flash";

export const DEFAULT_AI_CHAT_MODEL = AI_CHAT_TRIAL_DEFAULT_MODEL_ID;

export const AGENT_CHAT_DEFAULT_MODEL_ID = AI_CHAT_TRIAL_DEFAULT_MODEL_ID;

export const THREAD_TITLE_AI_CHAT_MODEL = "meta-llama/llama-3.1-8b-instruct";

export const CHAT_THREAD_MESSAGE_SCHEMA_VERSION = 2 as const;

const TOOL_RESULT_STATES = new Set([
  "result",
  "output-available",
  "output-error",
  "output-denied",
]);
const CHAT_MESSAGE_ROLES = new Set<ChatMessageRole>([
  "user",
  "assistant",
  "system",
  "signal",
]);
const CHAT_MESSAGE_TYPES = new Set<ChatMessageType>([
  "text",
  "tool-call",
  "tool-result",
  "reasoning",
  "source",
  "signal",
]);

export const isChatMessageRecord = (
  value: unknown,
): value is Record<string, unknown> =>
  value != null && typeof value === "object" && !Array.isArray(value);

export const isChatMessageToolResultState = (value: unknown): boolean =>
  typeof value === "string" && TOOL_RESULT_STATES.has(value);

function getOpenRouterText(content: OpenRouterMessage["content"]): string {
  if (typeof content === "string") {
    return content;
  }

  return content
    .filter(
      (part): part is Extract<(typeof content)[number], { type: "text" }> =>
        part.type === "text",
    )
    .map((part) => part.text)
    .join("\n\n");
}

export function isChatMessageEntity(
  value: unknown,
): value is ChatMessageEntity {
  if (!isChatMessageRecord(value) || !isChatMessageRecord(value.content)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    CHAT_MESSAGE_ROLES.has(value.role as ChatMessageRole) &&
    CHAT_MESSAGE_TYPES.has(value.type as ChatMessageType) &&
    typeof value.createdAt === "string" &&
    value.content.format === CHAT_THREAD_MESSAGE_SCHEMA_VERSION &&
    Array.isArray(value.content.parts)
  );
}

export function getChatMessageText(message: ChatMessageEntity): string {
  return message.content.parts
    .map((part) => {
      if (part.type === "text" && typeof part.text === "string") {
        return part.text;
      }
      return "";
    })
    .filter((text) => text.length > 0)
    .join("\n\n");
}

export function getChatMessageEditorContent(
  message: ChatMessageEntity,
): JSONContent | undefined {
  return getChatMessageMemexMetadata(message)?.editor_content;
}

export function getChatMessageOpenRouterMessage(
  message: ChatMessageEntity,
): OpenRouterMessage | undefined {
  return getChatMessageMemexMetadata(message)?.llm_message;
}

export function getChatMessageOpenRouterText(
  message: ChatMessageEntity,
): string {
  const openRouterMessage = getChatMessageOpenRouterMessage(message);
  return openRouterMessage
    ? getOpenRouterText(openRouterMessage.content)
    : getChatMessageText(message);
}
