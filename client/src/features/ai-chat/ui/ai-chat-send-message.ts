import type { Effect } from "effect";
import { resolveContentEntityByAnyId } from "../utils/reference-counters";
import { hasCachedConnectedAIProvider } from "@/features/ai-runtime/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { JSONContent } from "@tiptap/core";
import type { LegacyChatMessageEntity as ChatMessageEntity } from "@app/common/features/ai-chat/types";
import type { AIChatStreamRequest } from "../logic/types";
import {
  createInitialAgentChatState,
  getAgentChatState,
  type AgentChatState,
} from "../utils/agent-chat-state";
import { readStreamTermination, runViewerTask } from "./chat-stream-lifecycle";
import {
  extractPlainTextFromEditorNode,
  initializeCopyMenuStates,
  initializeEditModes,
  initializeSearchStates,
  initializeTagPickerStates,
} from "./chat-message-helpers";
import {
  AUTHENTICATION_REQUIRED_ERROR_CODE,
  getSendModelErrorFor,
} from "../utils/ai-chat-model-source";
import { getIncludeWebResultsFor } from "../utils/ai-chat-model-picker";
import {
  prepareAgentReferenceContextEffect,
  type PreparedAgentReferenceContext,
} from "./chat-unsaved-references";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { syncAgentActivityClock } from "./ai-chat-agent-activity";
import { resetComposerInstantExecute } from "./ai-chat-composer-state";
import { setEditMode } from "./ai-chat-message-editing";
import {
  getCurrentPageContentId,
  getCurrentPageThreadHistoryContentId,
} from "./ai-chat-references";
import { performStreamWithSession } from "./ai-chat-stream-response";
import {
  createStreamSession,
  disposeSession,
  isActiveStreamSession,
} from "./ai-chat-stream-sessions";
import {
  getLiveGlobalState,
  isDebugAskAIEnabled,
  liveViewSource,
  selectedSpeed,
} from "./ai-chat-view-source";

export type AIChatSendMessageContext = Pick<
  AIChatOperationContext,
  | "aiChatSettings"
  | "continueReadOnlyThreadInNewThread"
  | "defaultChatModel"
  | "deps"
  | "events"
  | "fields"
  | "generateThreadId"
  | "getEditorCacheId"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "getViewSource"
  | "handleSendMessageError"
  | "hasValidOpenRouterApiKey"
  | "insufficientCreditsDisplayMessage"
  | "loadOpenRouterFavoriteModelDetails"
  | "loadSelectedModelMetadata"
  | "openRouterApiKey"
  | "openRouterSelectedModelIds"
  | "resolveContentEntityByAnyId"
  | "selectedModelSelection"
  | "selectedThinkingLevel"
  | "sendNextQueuedFollowUpMessage"
  | "setState"
  | "waitForInitialization"
>;

export async function sendMessage(
  ctx: AIChatSendMessageContext,
  messageId: number,
  options?: {
    bypassAuthGate?: boolean;
    bypassClientActionGate?: boolean;
    userActionId?: string;
    queuedContent?: JSONContent;
  },
) {
  const editorId = ctx.getEditorCacheId(messageId.toString());
  try {
    await executeSendMessage(ctx, messageId, options);
  } finally {
    if (!ctx.getSignal().aborted && !ctx.getState().isStreaming) {
      resetComposerInstantExecute(ctx, editorId);
    }
  }
}

async function executeSendMessage(
  ctx: AIChatSendMessageContext,
  messageId: number,
  options?: {
    bypassAuthGate?: boolean;
    bypassClientActionGate?: boolean;
    userActionId?: string;
    queuedContent?: JSONContent;
  },
) {
  if (ctx.getState().isHistoryOnlyThread) return;
  if (isDebugAskAIEnabled(ctx)) {
    ctx.deps.services.logger.debug("[AskAI][ai-chat-logic] sendMessage:start", {
      messageId,
      threadId: ctx.getState().threadId,
      agentSessionId: ctx.getInputs().agentSessionId,
      authGateState: ctx.getState().authGateState,
      isStreaming: ctx.getState().isStreaming,
      messages: ctx.getState().messages.map((message) => ({
        id: message.id,
        role: message.llmMessage?.role ?? "draft",
      })),
    });
  }
  if (ctx.getState().isStreaming) {
    if (isDebugAskAIEnabled(ctx)) {
      ctx.deps.services.logger.debug(
        "[AskAI][ai-chat-logic] sendMessage:blockedStreaming",
        {
          messageId,
        },
      );
    }
    return;
  }

  if (ctx.getState().pendingApprovals.length > 0) {
    return;
  }

  if (ctx.getState().sendMessageError != null) {
    ctx.setState({ sendMessageError: null });
  }

  if (
    ctx.getState().authGateState === "blocked" &&
    options?.bypassAuthGate !== true
  ) {
    if (isDebugAskAIEnabled(ctx)) {
      ctx.deps.services.logger.debug(
        "[AskAI][ai-chat-logic] sendMessage:blockedAuthGate",
        {
          messageId,
          authGateState: ctx.getState().authGateState,
        },
      );
    }
    return;
  }

  if (options?.bypassClientActionGate !== true) {
    const isAllowed = ctx.deps.globalLogic.isActionAllowed({
      showPricingModal: true,
      requiresCredits: false,
    });
    if (!isAllowed) {
      if (isDebugAskAIEnabled(ctx)) {
        ctx.deps.services.logger.debug(
          "[AskAI][ai-chat-logic] sendMessage:blockedClientActionGate",
          {
            messageId,
          },
        );
      }
      return;
    }
  }

  const signal = ctx.getSignal();
  // Each send without a connected AI provider shows the setup again.
  // The client holds the provider connections and keeps them live, so a
  // connected one sends at once; a failed request still shows its error.
  const providerCheck = hasCachedConnectedAIProvider(ctx.deps.globalLogic)
    ? { status: "connected" as const }
    : await ctx
        .getInputs()
        .uiCapabilities.aiRuntime.checkAISubscriptionSetupIfMissing(
          ctx.deps.globalLogic,
          { signal },
        );
  if (signal.aborted) return;
  if (providerCheck.status === "setup-shown") {
    return;
  }
  if (providerCheck.status === "error") {
    if (!providerCheck.alreadyCaptured) {
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error: providerCheck.error,
        options: {
          context: "AI chat provider connection check failed",
          errorClass: "red",
        },
      });
    }
    ctx.setState({
      loadState: "error",
      sendMessageError: providerCheck.message,
    });
    return;
  }

  if (
    ctx.fields.readOnlyLoadedThreadId != null &&
    ctx.getState().threadId === ctx.fields.readOnlyLoadedThreadId
  ) {
    await ctx.continueReadOnlyThreadInNewThread(messageId, options);
    return;
  }

  // Ask can run before the default model loads.
  const initRequestId = ++ctx.fields.latestStreamRequestId;
  const initWait = await runViewerTask({
    name: "aiChatWaitForInitialization",
    signal,
    deps: ctx.deps,
    work: () => ctx.waitForInitialization(),
  });
  if (
    initWait.kind === "interrupted" ||
    signal.aborted ||
    initRequestId !== ctx.fields.latestStreamRequestId
  ) {
    return;
  }
  let { mode, messages } = ctx.getState();

  // Check if we're editing an existing message (going back in chat history)
  const targetIndex = messages.findIndex((msg) => msg.id === messageId);
  const targetMessage = messages[targetIndex];
  const isExistingMessage = targetMessage?.llmMessage != null;
  // A message the provider never accepted is not in the saved
  // conversation. Restart at the first later saved user message, or,
  // when there is none, send it as a new turn after the saved ones.
  const persistedRestartMessageId = isExistingMessage
    ? (targetMessage.persistedMessageId ??
      messages
        .slice(targetIndex + 1)
        .find(
          (message) =>
            message.llmMessage?.role === "user" &&
            message.persistedMessageId != null,
        )?.persistedMessageId)
    : undefined;
  const isProviderRestart = persistedRestartMessageId != null;
  const conversationRestart: AIChatStreamRequest["conversationRestart"] =
    isProviderRestart && persistedRestartMessageId
      ? {
          messageId: persistedRestartMessageId,
          expectedRevision: ctx.getState().providerConversationRevision,
        }
      : undefined;
  const restartFromConversationMessageIndex =
    isExistingMessage && !isProviderRestart
      ? messages
          .slice(0, targetIndex)
          .filter((message) => message.llmMessage != null).length
      : undefined;

  if (
    conversationRestart != null ||
    restartFromConversationMessageIndex != null
  ) {
    messages = messages.slice(0, targetIndex + 1);
    if (!conversationRestart) {
      ctx.setState({
        messages,
        editModes: initializeEditModes(messages),
      });
    }
  }

  ctx.setState({
    loadState: "running",
    isStreaming: true,
    streamingStage: "gathering-context",
    referencePersistenceState: "pristine",
    referencePersistenceLastError: null,
    referencePersistenceStats: null,
  });

  const getEditor = ctx.deps.globalLogic.getEditor?.bind(ctx.deps.globalLogic);
  const targetEditor = options?.queuedContent
    ? undefined
    : (getEditor?.(ctx.getEditorCacheId(messageId.toString())) ??
      ctx.deps.globalLogic.getActiveEditor());
  const activeEditor = targetEditor;
  if (isDebugAskAIEnabled(ctx)) {
    ctx.deps.services.logger.debug(
      "[AskAI][ai-chat-logic] sendMessage:resolvedEditor",
      {
        messageId,
        expectedEditorId: ctx.getEditorCacheId(messageId.toString()),
        hasExpectedEditor:
          getEditor?.(ctx.getEditorCacheId(messageId.toString())) != null,
        hasActiveEditor: ctx.deps.globalLogic.getActiveEditor() != null,
        hasSelectedEditor: activeEditor != null,
        selectedEditorIsEmpty: activeEditor?.isEmpty?.(),
      },
    );
  }
  if (!options?.queuedContent && (!activeEditor || activeEditor.isEmpty?.())) {
    ctx.setState({
      loadState: "pristine",
      isStreaming: false,
      streamingStage: null,
    });
    throw new Error("Cannot send an empty AI chat message");
  }

  const currentMessageId = messageId;
  const streamingMessageId = currentMessageId + 1;
  const streamingMessage: ChatMessageEntity = {
    id: streamingMessageId,
    content: { type: "doc", content: [] },
  };
  const newEditorId = currentMessageId + 2;
  // A queued follow-up is sent from the queue, not from the draft, so
  // the user's draft moves on to the next composer, as in T3 Code.
  const carriedDraftContent: JSONContent | undefined = options?.queuedContent
    ? (getEditor?.(
        ctx.getEditorCacheId(messageId.toString()),
      )?.getEditorJSONState() ?? targetMessage?.content)
    : undefined;
  const newEditorMessage: ChatMessageEntity = {
    id: newEditorId,
    content: carriedDraftContent ?? { type: "doc", content: [] },
  };
  setEditMode(ctx, messageId.toString(), "edit");

  const editorJsonContent =
    options?.queuedContent ?? activeEditor?.getEditorJSONState();
  if (!editorJsonContent) {
    ctx.setState({
      loadState: "pristine",
      isStreaming: false,
      streamingStage: null,
    });
    throw new Error("No JSON content in editor found");
  }
  const previousThreadId = ctx.getState().threadId;
  const previousAgentChat = getAgentChatState(ctx.getState());
  const previousEditModes = ctx.getState().editModes;
  const previousIsSearchOpen = ctx.getState().isSearchOpen;
  const previousIsTagPickerOpen = ctx.getState().isTagPickerOpen;
  const previousIsCopyMenuOpen = ctx.getState().isCopyMenuOpen;
  const threadId = previousThreadId ?? ctx.generateThreadId();

  const currentMessages = [...messages];
  const indexToUpdate = currentMessages.findIndex((m) => m.id === messageId);
  const plainText = extractPlainTextFromEditorNode(editorJsonContent).trim();
  const optimisticMessageToSave: ChatMessageEntity = {
    id: messageId,
    persistedMessageId: targetMessage?.persistedMessageId,
    content: editorJsonContent,
    llmMessage: {
      role: "user",
      content: "User Request: " + plainText,
    },
  };

  if (indexToUpdate !== -1) {
    currentMessages[indexToUpdate] = optimisticMessageToSave;
  }

  // A model the client already knows is unusable answers with its error
  // at once, without a working run.
  const sendModelError = conversationRestart
    ? null
    : getSendModelErrorFor(liveViewSource(ctx));
  if (sendModelError) {
    if (sendModelError.errorCode !== AUTHENTICATION_REQUIRED_ERROR_CODE) {
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error: sendModelError,
        options: {
          context: "AI chat send without a usable model",
          errorClass: "red",
        },
      });
    }
    const failedMessages: ChatMessageEntity[] = [
      ...currentMessages,
      {
        ...streamingMessage,
        llmMessage: { role: "assistant", content: "" },
        error: sendModelError.message,
        ...(sendModelError.errorCode
          ? { errorCode: sendModelError.errorCode }
          : {}),
      },
      newEditorMessage,
    ];
    ctx.setState({
      loadState: "pristine",
      isStreaming: false,
      streamingStage: null,
      messages: failedMessages,
      editModes: initializeEditModes(failedMessages),
      isSearchOpen: initializeSearchStates(failedMessages),
      isTagPickerOpen: initializeTagPickerStates(failedMessages),
      isCopyMenuOpen: initializeCopyMenuStates(failedMessages),
    });
    return;
  }

  const nextMessages = [...currentMessages, streamingMessage, newEditorMessage];
  const nextEditModes = initializeEditModes(nextMessages);
  const agentChat: AgentChatState = {
    ...createInitialAgentChatState(),
    activityStartedAt: new Date().toISOString(),
    connectionStatus: "starting",
  };

  const session = createStreamSession(ctx, {
    threadId,
    isConversationRestart: conversationRestart != null,
  });
  syncAgentActivityClock(ctx, agentChat);
  ctx.setState({
    threadId,
    messages: conversationRestart
      ? ctx
          .getState()
          .messages.map((message) =>
            message.id === messageId
              ? { ...message, content: editorJsonContent }
              : message,
          )
      : nextMessages,
    isStreaming: true,
    ...(!conversationRestart
      ? {
          editModes: nextEditModes,
          isSearchOpen: initializeSearchStates(nextMessages),
          isTagPickerOpen: initializeTagPickerStates(nextMessages),
          isCopyMenuOpen: initializeCopyMenuStates(nextMessages),
        }
      : {}),
    ...getAgentChatState(agentChat),
    agentActivityNowMs: Date.now(),
    isAgentActivityHistoryExpanded: false,
    expandedAgentActivitySectionIds: {},
  });
  ctx.getInputs().onAgentSessionChange?.(threadId);

  let preparedReferenceContext: PreparedAgentReferenceContext;
  try {
    const preparedContextResult = await runViewerTask({
      name: "aiChatPrepareAgentReferenceContext",
      signal: session.viewSignal,
      deps: ctx.deps,
      work: () =>
        prepareAgentReferenceContext(ctx, {
          editorContentJson: editorJsonContent,
        }),
    });
    if (
      preparedContextResult.kind === "interrupted" ||
      !isActiveStreamSession(ctx, session)
    ) {
      disposeSession(ctx, session);
      return;
    }
    preparedReferenceContext = preparedContextResult.value;
  } catch (error) {
    if (!isActiveStreamSession(ctx, session) || ctx.getSignal().aborted) {
      disposeSession(ctx, session);
      return;
    }
    disposeSession(ctx, session);
    syncAgentActivityClock(ctx, previousAgentChat);
    ctx.setState({
      threadId: previousThreadId,
      messages: conversationRestart ? ctx.getState().messages : messages,
      ...(!conversationRestart
        ? {
            editModes: previousEditModes,
            isSearchOpen: previousIsSearchOpen,
            isTagPickerOpen: previousIsTagPickerOpen,
            isCopyMenuOpen: previousIsCopyMenuOpen,
          }
        : {}),
      ...previousAgentChat,
      isAgentActivityHistoryExpanded: false,
      expandedAgentActivitySectionIds: {},
    });
    ctx.getInputs().onAgentSessionChange?.(previousThreadId);
    ctx.handleSendMessageError(
      error,
      "AI chat initialization or reference preparation failed before agent start",
    );
    return;
  }

  if (
    activeEditor &&
    preparedReferenceContext.editorContentJson !== editorJsonContent
  ) {
    activeEditor.setContent(preparedReferenceContext.editorContentJson);
  }
  const messageToSave: ChatMessageEntity = {
    id: messageId,
    persistedMessageId: targetMessage?.persistedMessageId,
    content: preparedReferenceContext.editorContentJson,
    llmMessage: {
      role: "user",
      content: "User Request: " + plainText,
    },
  };

  if (indexToUpdate !== -1) {
    currentMessages[indexToUpdate] = messageToSave;
  }

  const pendingMessages = [
    ...currentMessages,
    streamingMessage,
    newEditorMessage,
  ];
  ctx.setState({
    messages: conversationRestart
      ? ctx.getState().messages.map((message) =>
          message.id === messageId
            ? {
                ...message,
                content: preparedReferenceContext.editorContentJson,
              }
            : message,
        )
      : pendingMessages,
  });

  const request: AIChatStreamRequest = {
    userActionId: options?.userActionId ?? generateUUID(),
    modelSelection: ctx.selectedModelSelection(),
    threadId,
    messageId,
    mode,
    thinkingLevel: ctx.selectedThinkingLevel(),
    speed: selectedSpeed(ctx),
    includeWebResults: getIncludeWebResultsFor(liveViewSource(ctx)),
    editorContentJson: preparedReferenceContext.editorContentJson,
    additionalSelectedContentIds:
      preparedReferenceContext.additionalSelectedContentIds,
    unsavedReferences: preparedReferenceContext.unsavedReferences,
    conversationRestart,
    restartFromConversationMessageIndex,
  };

  try {
    await performStreamWithSession(
      ctx,
      session,
      request,
      conversationRestart ? pendingMessages : undefined,
    );
  } catch (error) {
    if (
      readStreamTermination(session) !== null ||
      session.requestId !== ctx.fields.latestStreamRequestId ||
      ctx.getSignal().aborted ||
      session.ownerViewSignal !== ctx.getSignal()
    ) {
      return;
    }
    ctx.handleSendMessageError(error, "AI chat streaming execution failed");
    return;
  }
}

function prepareAgentReferenceContext(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getSignal" | "resolveContentEntityByAnyId"
  >,
  params: {
    editorContentJson: JSONContent;
  },
): Effect.Effect<PreparedAgentReferenceContext, unknown> {
  return prepareAgentReferenceContextEffect({
    editorContentJson: params.editorContentJson,
    globalLogic: ctx.deps.globalLogic,
    liveGlobalState: getLiveGlobalState(ctx),
    services: ctx.deps.services,
    signal: ctx.getSignal(),
    resolveContentEntityByAnyId: (id) => ctx.resolveContentEntityByAnyId(id),
    getCurrentPageContentId: () => getCurrentPageThreadHistoryContentId(ctx),
  });
}
