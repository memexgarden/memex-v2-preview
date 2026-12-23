import type { JSONContent } from "@tiptap/core";
import type { ChatThreadEntity } from "@app/common/features/page-interactions/types";
import type { LegacyChatMessageEntity as ChatMessageEntity } from "@app/common/features/ai-chat/types";
import type { MemexEditorRef } from "@/features/editor/types";
import { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  extractStoredReferenceIds,
  replacePromptReferencesWithStoredTokens,
} from "@app/common/features/core/utils/ai/reference-tokens";
import { convertMarkdownToEditorContent } from "../utils/markdown-to-editor-content";
import {
  createAgentChatStateFromThread,
  createChatThreadViewMessages,
} from "../utils/chat-thread-message-view";
import { extractAssistantReasoningByMessageId } from "./assistant-reasoning";
import { extractSteeredMessagesByMessageId } from "./steered-messages";
import {
  createInitialAgentChatState,
  getAgentChatState,
  type AgentChatState,
} from "../utils/agent-chat-state";
import {
  EMPTY_DOC,
  isEmptyJsonDoc,
  extractAssistantMarkdownForHydration,
  hasStoredMarkdownSyntax,
  isPlainTextEditorDocument,
  removeThreadWideFallbackReferenceBlock,
} from "./chat-content-helpers";
import {
  deriveReferenceMap,
  ensureTrailingDraftMessage,
  getInitialReferenceCounter,
  initializeCopyMenuStates,
  initializeEditModes,
  initializeSearchStates,
  initializeTagPickerStates,
  resolveLoadedThreadReferences,
} from "./chat-message-helpers";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { syncAgentActivityClock } from "./ai-chat-agent-activity";
import { resetComposerInstantExecute } from "./ai-chat-composer-state";
import { loadModelsForCurrentRuntime } from "./ai-chat-provider-models";
import {
  cacheContentEntities,
  ensureReferenceCounterForRenderedContentId,
} from "./ai-chat-references";
import { detachActiveStream } from "./ai-chat-stream-sessions";
import { showThreadHistory } from "./ai-chat-thread-history-sidebar";
import { getLiveGlobalState, selectedModelSource } from "./ai-chat-view-source";

export type AIChatThreadLoadingContext = Pick<
  AIChatOperationContext,
  "deps" | "getInputs" | "getState" | "resolveContentEntityByAnyId" | "setState"
>;

export async function loadThread(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "defaultChatModel"
    | "deps"
    | "events"
    | "fields"
    | "getInputs"
    | "getSignal"
    | "getState"
    | "getViewSource"
    | "hasValidOpenRouterApiKey"
    | "loadOpenRouterFavoriteModelDetails"
    | "loadSelectedModelMetadata"
    | "openRouterApiKey"
    | "openRouterSelectedModelIds"
    | "resolveContentEntityByAnyId"
    | "setState"
  >,
  threadId: string,
  options?: {
    setActiveThread?: boolean;
    targetMessageId?: number;
  },
) {
  const { targetMessageId } = options ?? {};
  if (threadId === ctx.getState().threadId && ctx.getState().isStreaming) {
    if (targetMessageId != null) {
      ctx.setState({ targetMessageId });
    }
    return;
  }

  const pendingMessages: ChatMessageEntity[] = [
    {
      id: 1,
      content: EMPTY_DOC,
    },
  ];

  ctx.getInputs().onAgentSessionChange?.(threadId);
  if (!threadId) {
    throw new Error("No thread ID found to load");
  }

  const signal = ctx.fields.threadRequest.start();
  detachActiveStream(ctx);

  ctx.fields.messageEditSnapshots.clear();
  ctx.fields.lastAuthFailureProvider = null;
  resetComposerInstantExecute(ctx);
  ctx.setState({
    threadId,
    threadTimelineKey: threadId,
    messages: pendingMessages,
    editModes: initializeEditModes(pendingMessages),
    isSearchOpen: initializeSearchStates(pendingMessages),
    isTagPickerOpen: initializeTagPickerStates(pendingMessages),
    isCopyMenuOpen: initializeCopyMenuStates(pendingMessages),
    responseNotesByMessageId: {},
    reasoningByMessageId: {},
    steeredMessagesByMessageId: {},
    existingReferenceIds: [],
    missingReferenceIds: [],
    referenceMap: {},
    referenceCounter: 1,
    queuedFollowUpMessages: [],
    editingQueuedFollowUpId: null,
    showAllQueuedFollowUps: false,
    showThreadHistory: false,
    sendMessageError: null,
    threadLoadState: "running",
    threadLoadError: null,
    loadingThreadId: threadId,
    targetMessageId,
    ...getAgentChatState(createInitialAgentChatState()),
    isAgentActivityHistoryExpanded: false,
    expandedAgentActivitySectionIds: {},
    approvalActionSelections: {},
    decidingApprovalIds: {},
    threadRuntime: undefined,
    isHistoryOnlyThread: false,
    providerConversationRevision: undefined,
    selectedModelSource: undefined,
    openRouterRuntimeModelId: undefined,
    providerRuntimeConnectionId: undefined,
    providerRuntimeModelId: undefined,
  });

  // Loading a different thread can reuse shared AI chat editor ids,
  // so clear any active editor selection before restored content syncs.
  ctx.deps.globalLogic.setActiveEditorId?.(null);

  await readThread(ctx, { threadId, targetMessageId, signal });
}

/** Loads a thread into the chat, unless the signal of its request aborts. */
async function readThread(
  ctx: AIChatLoadedThreadContext,
  {
    threadId,
    targetMessageId,
    signal,
  }: { threadId: string; targetMessageId?: number; signal: AbortSignal },
): Promise<void> {
  try {
    const entities = await getAgentChatThread(ctx, threadId);
    if (signal.aborted) {
      return;
    }

    if (!entities) {
      ctx.setState({
        threadId,
        threadLoadState: "error",
        threadLoadError: "Thread not found.",
        loadingThreadId: undefined,
      });
      return;
    }

    const thread = entities.find(
      (entity): entity is ChatThreadEntity => entity.type === "chatThread",
    );
    const ownerUserId =
      typeof thread?.user_id === "string" ? thread.user_id : null;
    const currentUserId = getLiveGlobalState(ctx).user?.id;
    const readOnly =
      ownerUserId != null &&
      typeof currentUserId === "string" &&
      ownerUserId !== currentUserId;
    ctx.fields.readOnlyLoadedThreadId =
      readOnly && thread != null ? thread.id : null;

    await applyLoadedThreadEntities(ctx, {
      entities,
      targetMessageId,
      loadingThreadId: undefined,
      readOnly,
    });
  } catch (error) {
    if (signal.aborted) {
      return;
    }

    ctx.deps.services.logger.error("Failed to load thread", { error });
    const errorMessage = error instanceof Error ? error.message : String(error);
    ctx.setState({
      threadId,
      threadLoadState: "error",
      threadLoadError: errorMessage,
      loadingThreadId: undefined,
    });
  }
}

type AIChatLoadedThreadContext = Pick<
  AIChatOperationContext,
  | "aiChatSettings"
  | "defaultChatModel"
  | "deps"
  | "fields"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "getViewSource"
  | "hasValidOpenRouterApiKey"
  | "loadOpenRouterFavoriteModelDetails"
  | "loadSelectedModelMetadata"
  | "openRouterApiKey"
  | "openRouterSelectedModelIds"
  | "resolveContentEntityByAnyId"
  | "setState"
>;

export async function applyLoadedThreadEntities(
  ctx: AIChatLoadedThreadContext,
  params: {
    entities: ContentEntity[];
    targetMessageId?: number;
    loadingThreadId?: string;
    readOnly: boolean;
  },
): Promise<void> {
  const thread = params.entities.find(
    (entity): entity is ChatThreadEntity => entity.type === "chatThread",
  );

  if (!thread) {
    throw new Error("Shared chat thread payload did not include a thread");
  }

  cacheContentEntities(ctx, params.entities);

  const references = params.entities.filter((e) => e.id !== thread.id) ?? [];
  const messagesArray = createChatThreadViewMessages(thread.messages);
  const isHistoryOnlyThread = !thread.agent_state.provider_runtime;
  const loadedAgentChat = createAgentChatStateFromThread(thread);
  const agentChat: AgentChatState = isHistoryOnlyThread
    ? {
        ...loadedAgentChat,
        connectionStatus: "idle",
        pendingApprovals: [],
      }
    : loadedAgentChat;
  assertLoadedMessageContent(messagesArray);
  const messages = isHistoryOnlyThread
    ? messagesArray.filter((message) => message.llmMessage != null)
    : params.readOnly
      ? messagesArray
      : ensureTrailingDraftMessage(messagesArray);
  const { allReferences, existingReferenceIds } = resolveLoadedThreadReferences(
    {
      references,
    },
  );
  cacheContentEntities(ctx, [thread, ...allReferences]);
  const referenceMap = deriveReferenceMap({
    references: allReferences,
    messages,
  });
  const initialRefCount = getInitialReferenceCounter(referenceMap);
  ctx.setState({
    referenceCounter: initialRefCount,
    existingReferenceIds,
    missingReferenceIds: [],
    referenceMap,
  });
  const hydratedMessages = hydrateLoadedAssistantMessages(
    ctx,
    messages,
    allReferences.map((reference) => reference.id),
  );
  syncAgentActivityClock(ctx, agentChat);

  ctx.setState({
    threadId: thread.id,
    providerConversationRevision:
      thread.agent_state.provider_runtime?.conversation_revision,
    messages: [...hydratedMessages],
    referenceCounter: initialRefCount,
    showThreadHistory: false,
    sendMessageError: null,
    threadLoadState: "success",
    threadLoadError: null,
    referencePersistenceState: "pristine",
    referencePersistenceLastError: null,
    referencePersistenceStats: null,
    loadingThreadId: params.loadingThreadId,
    editModes: initializeEditModes(hydratedMessages),
    isSearchOpen: initializeSearchStates(hydratedMessages),
    isTagPickerOpen: initializeTagPickerStates(hydratedMessages),
    isCopyMenuOpen: initializeCopyMenuStates(hydratedMessages),
    responseNotesByMessageId: {},
    reasoningByMessageId: extractAssistantReasoningByMessageId(
      thread.messages,
      hydratedMessages,
    ),
    steeredMessagesByMessageId: extractSteeredMessagesByMessageId(
      thread.messages,
      hydratedMessages,
    ),
    existingReferenceIds,
    missingReferenceIds: [],
    referenceMap,
    targetMessageId: params.targetMessageId,
    ...getAgentChatState(agentChat),
    agentActivityNowMs: Date.now(),
    threadRuntime: thread.agent_state.provider_runtime ? "provider" : undefined,
    isHistoryOnlyThread,
    selectedModelSource: undefined,
    openRouterRuntimeModelId: undefined,
    providerRuntimeConnectionId:
      thread.agent_state?.provider_runtime?.connection_id,
    providerRuntimeModelId: undefined,
  });
  if (!isHistoryOnlyThread) {
    // The cached load reads the connections from settings, so it
    // waits for settings to have them.
    await loadModelsForCurrentRuntime(ctx, {
      cachedOnly: true,
      connectionsFromSettings: true,
    });
  }
}

function hydrateLoadedAssistantMessages(
  ctx: AIChatThreadLoadingContext,
  messages: ChatMessageEntity[],
  fallbackReferenceContentEntityIds: string[],
): ChatMessageEntity[] {
  let didHydrateMessage = false;
  const hydratedMessages = messages.map((message) => {
    const content = buildLoadedAssistantMessageContent(
      ctx,
      message,
      fallbackReferenceContentEntityIds,
    );
    if (content == null) {
      return message;
    }

    didHydrateMessage = true;
    return {
      ...message,
      content,
    };
  });

  return didHydrateMessage ? hydratedMessages : messages;
}

function buildLoadedAssistantMessageContent(
  ctx: AIChatThreadLoadingContext,
  message: ChatMessageEntity,
  fallbackReferenceContentEntityIds: string[],
): JSONContent | null {
  const markdown = extractAssistantMarkdownForHydration(message);
  const cleanedExistingContent =
    markdown != null && extractStoredReferenceIds(markdown).length === 0
      ? removeThreadWideFallbackReferenceBlock(
          message.content,
          fallbackReferenceContentEntityIds,
        )
      : null;
  const shouldRepairLegacyAgentMarkdown =
    message.aiRun != null &&
    markdown != null &&
    hasStoredMarkdownSyntax(markdown) &&
    isPlainTextEditorDocument(message.content);
  if (
    markdown == null ||
    (!isEmptyJsonDoc(message.content) && !shouldRepairLegacyAgentMarkdown)
  ) {
    return cleanedExistingContent;
  }

  return buildAssistantContentFromMarkdown(ctx, markdown);
}

export function buildAssistantContentFromMarkdown(
  ctx: AIChatThreadLoadingContext,
  markdown: string,
  promptReferenceIdsByNumber?: ReadonlyMap<number, string>,
): JSONContent {
  const canonicalMarkdown = replacePromptReferencesWithStoredTokens(markdown, {
    getContentIdForRefNumber: (number) =>
      promptReferenceIdsByNumber?.get(number),
  });
  const hydrate = (node: JSONContent): JSONContent => {
    if (
      node.type === "memex-inline-reference" &&
      typeof node.attrs?.contentId === "string"
    ) {
      ensureReferenceCounterForRenderedContentId(ctx, node.attrs.contentId);
      const runtime = ctx
        .getInputs()
        .buildReferenceRuntime(
          { contentId: node.attrs.contentId },
          "assistant",
          ctx.deps.globalLogic,
          ctx.deps.services.runtimeConfig,
          "settled",
          undefined,
        );
      return {
        ...node,
        attrs: {
          ...runtime.attrs,
          referenceType: runtime.referenceType,
          renderType: "small",
        },
      };
    }
    return node.content
      ? { ...node, content: node.content.map(hydrate) }
      : node;
  };
  const content =
    convertMarkdownToEditorContent(canonicalMarkdown).map(hydrate);
  return {
    type: "doc",
    content: content.length ? content : [{ type: "paragraph" }],
  };
}

function assertLoadedMessageContent(messages: ChatMessageEntity[]): void {
  const invalidUserMessage = messages.find(
    (message) =>
      message.llmMessage?.role === "user" && isEmptyJsonDoc(message.content),
  );

  if (!invalidUserMessage) {
    return;
  }

  throw new Error(
    `Loaded thread message ${invalidUserMessage.id} is missing persisted user content`,
  );
}

async function getAgentChatThread(
  ctx: Pick<AIChatOperationContext, "deps">,
  threadId: string,
): Promise<ContentEntity[] | null> {
  return ctx.deps.bgModules.aiChat.getThread(threadId);
}

export function restoreUserMessageFromStoredContent(
  ctx: Pick<AIChatOperationContext, "deps" | "getEditorCacheId" | "getState">,
  messageId: number,
  editorRef?: MemexEditorRef | null,
): void {
  const message = ctx.getState().messages.find((msg) => msg.id === messageId);
  if (message?.llmMessage?.role !== "user" || isEmptyJsonDoc(message.content)) {
    return;
  }

  const editor =
    editorRef ??
    ctx.deps.globalLogic.getEditor(ctx.getEditorCacheId(messageId.toString()));
  if (!editor) {
    return;
  }

  if (
    JSON.stringify(editor.getEditorJSONState()) ===
    JSON.stringify(message.content)
  ) {
    return;
  }

  editor.setContent(message.content);
}
