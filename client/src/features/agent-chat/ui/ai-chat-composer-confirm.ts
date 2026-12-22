import type { EditorConfirmEditOptions } from "@/features/dashboard/types";
import type { AIChatState } from "./ai-chat-logic-types";
import { isChatModelLoadingFor } from "../utils/ai-chat-model-picker";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import {
  saveQueuedFollowUpEdit,
  sendFollowUpWhileRunning,
} from "./ai-chat-follow-up-queue";
import { setActiveEditorId, setEditMode } from "./ai-chat-message-editing";
import { handleSendMessageError } from "./ai-chat-send-errors";
import { sendMessage } from "./ai-chat-send-message";

export type AIChatComposerConfirmContext = Pick<
  AIChatOperationContext,
  | "aiChatSettings"
  | "continueReadOnlyThreadInNewThread"
  | "deps"
  | "events"
  | "executeTask"
  | "fields"
  | "generateThreadId"
  | "getEditorCacheId"
  | "getInputs"
  | "getLiveGlobalState"
  | "getSendableChatModelId"
  | "getSignal"
  | "getState"
  | "handleSendMessageError"
  | "hasExplicitChatModelSelection"
  | "hasValidOpenRouterApiKey"
  | "insufficientCreditsDisplayMessage"
  | "isDebugAskAIEnabled"
  | "liveViewSource"
  | "loadOpenRouterFavoriteModelDetails"
  | "loadSelectedModelMetadata"
  | "openRouterSelectedModels"
  | "plugins"
  | "registerCleanup"
  | "resolveContentEntityByAnyId"
  | "selectedModelSelection"
  | "selectedModels"
  | "selectedSpeed"
  | "selectedThinkingLevel"
  | "sendNextQueuedFollowUpMessage"
  | "setState"
  | "subscribe"
  | "unavailableChatModelMessage"
  | "waitForInitialization"
>;

/**
 * The confirm action of a message's composer: sends the message, or queues
 * it as a follow-up while a reply is streaming.
 */
export function confirmMessage(
  ctx: AIChatComposerConfirmContext,
  msg: AIChatState["messages"][number],
  params: {
    index: number;
    isLastMessage: boolean;
    debugAskAIEnabled: boolean;
    options?: EditorConfirmEditOptions;
  },
): void {
  const { index, isLastMessage, debugAskAIEnabled, options } = params;
  const state = ctx.getState();
  if (debugAskAIEnabled) {
    ctx.deps.services.logger.debug("[AskAI][ai-chat-view] onConfirm", {
      messageId: msg.id,
      threadId: state.threadId,
      authGateState: state.authGateState,
    });
  }
  setActiveEditorId(ctx, msg.id.toString());
  if (
    state.editingQueuedFollowUpId != null &&
    isLastMessage &&
    msg.llmMessage == null
  ) {
    saveQueuedFollowUpEdit(ctx);
    return;
  }
  if (state.isStreaming && isLastMessage && msg.llmMessage == null) {
    sendFollowUpWhileRunning(ctx, Number(msg.id), false);
    return;
  }
  // The message waits until the provider's model has loaded; the model
  // picker shows "Loading model..." meanwhile.
  if (isChatModelLoadingFor(ctx.liveViewSource())) {
    confirmOnceModelLoaded(ctx, () => confirmMessage(ctx, msg, params));
    return;
  }
  const sentMessages = state.messages.filter((m) => m.llmMessage !== undefined);
  const isFirstMessageInEmptyArray = sentMessages.length === 0;
  const isFirstMessage = index === 0;

  const instantSendBypass =
    options?.instantExecute === true
      ? {
          bypassAuthGate: true,
          bypassClientActionGate: true,
        }
      : undefined;

  void sendMessage(ctx, Number(msg.id), {
    ...instantSendBypass,
    userActionId: options?.userActionId,
  }).catch((error) =>
    handleSendMessageError(ctx, error, "AI chat send message UI failed"),
  );

  if (!((isFirstMessageInEmptyArray && isFirstMessage) || isLastMessage)) {
    setEditMode(ctx, msg.id.toString(), "view");
  }
}

function confirmOnceModelLoaded(
  ctx: AIChatComposerConfirmContext,
  confirm: () => void,
): void {
  ctx.fields.cancelConfirmOnceModelLoaded?.();
  const threadId = ctx.getState().threadId;
  const stop = () => {
    unsubscribe();
    if (ctx.fields.cancelConfirmOnceModelLoaded === stop) {
      ctx.fields.cancelConfirmOnceModelLoaded = null;
    }
  };
  const unsubscribe = ctx.subscribe(() => {
    if (ctx.getState().threadId !== threadId) {
      stop();
      return;
    }
    if (isChatModelLoadingFor(ctx.liveViewSource())) return;
    stop();
    confirm();
  });
  ctx.fields.cancelConfirmOnceModelLoaded = stop;
  ctx.registerCleanup(stop);
}
