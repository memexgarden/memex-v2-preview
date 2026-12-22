import { emitErrorToContentScript } from "@/content-script/events";
import { getAgentChatState } from "../utils/agent-chat-state";
import { EMPTY_DOC } from "./chat-content-helpers";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { syncAgentActivityClock } from "./ai-chat-agent-activity";
import { resetComposerInstantExecute } from "./ai-chat-composer-state";

export type AIChatSendErrorsContext = Pick<
  AIChatOperationContext,
  | "deps"
  | "events"
  | "fields"
  | "getInputs"
  | "getLiveGlobalState"
  | "getSignal"
  | "getState"
  | "plugins"
  | "resolveContentEntityByAnyId"
  | "setState"
  | "waitForInitialization"
>;

export function handleSendMessageError(
  ctx: AIChatSendErrorsContext,
  error: unknown,
  context: string = "AI chat send message failure",
) {
  ctx.deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context,
      errorClass: "red",
    },
  });
  const message = error instanceof Error ? error.message : String(error);
  const agentChat =
    ctx.getState().connectionStatus === "starting" && ctx.getState().run == null
      ? {
          ...getAgentChatState(ctx.getState()),
          connectionStatus: "error" as const,
        }
      : getAgentChatState(ctx.getState());
  syncAgentActivityClock(ctx, agentChat);
  emitErrorToContentScript({
    logger: ctx.deps.services.logger,
    events: ctx.getInputs().events,
    message: `Failed to send AI chat message: ${message}`,
  });
  resetComposerInstantExecute(ctx);
  // A send that failed after its reply placeholder was added shows the
  // failure on that reply, as performStream does, instead of an empty row.
  const messages = [...ctx.getState().messages];
  const placeholderIndex = messages.length - 2;
  const placeholder = messages[placeholderIndex];
  const hasReplyPlaceholder =
    placeholder != null && placeholder.llmMessage == null;
  if (hasReplyPlaceholder) {
    const errorCode =
      error != null && typeof error === "object"
        ? ((error as { errorCode?: unknown; code?: unknown }).errorCode ??
          (error as { errorCode?: unknown; code?: unknown }).code)
        : undefined;
    messages[placeholderIndex] = {
      ...placeholder,
      content: EMPTY_DOC,
      llmMessage: { role: "assistant", content: "" },
      error: message,
      ...(typeof errorCode === "string" ? { errorCode } : {}),
    };
  }
  ctx.setState({
    isStreaming: false,
    loadState: "error",
    sendMessageError: hasReplyPlaceholder ? null : message,
    streamingStage: null,
    ...getAgentChatState(agentChat),
    ...(hasReplyPlaceholder ? { messages } : {}),
  });
}

export function dismissSendMessageError(ctx: AIChatSendErrorsContext): void {
  if (ctx.getState().sendMessageError == null) return;
  ctx.setState({ sendMessageError: null });
}
