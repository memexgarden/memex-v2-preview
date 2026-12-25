import { Effect } from "effect";
import { hasCachedConnectedAIProvider } from "@/features/ai-runtime/types";
import { reportChatError } from "./ai-chat-error-report";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { trackAccount } from "./ai-chat-read-scope";
import { isDebugAskAIEnabled } from "./ai-chat-view-source";

export interface SendGateOptions {
  bypassAuthGate?: boolean;
  bypassClientActionGate?: boolean;
}

/** False when the chat, the plan or a missing AI provider stops the send. */
export function canSendMessageEffect(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "fields" | "getInputs" | "getSignal" | "getState" | "setState"
  >,
  messageId: number,
  options?: SendGateOptions,
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    if (ctx.getState().isHistoryOnlyThread) return false;
    if (isDebugAskAIEnabled(ctx)) {
      ctx.deps.services.logger.debug(
        "[AskAI][ai-chat-logic] sendMessage:start",
        {
          messageId,
          threadId: ctx.getState().threadId,
          agentSessionId: ctx.getInputs().agentSessionId,
          authGateState: ctx.getState().authGateState,
          isStreaming: ctx.getState().isStreaming,
          messages: ctx.getState().messages.map((message) => ({
            id: message.id,
            role: message.llmMessage?.role ?? "draft",
          })),
        },
      );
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
      return false;
    }

    if (ctx.getState().pendingApprovals.length > 0) {
      return false;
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
      return false;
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
        return false;
      }
    }

    const signal = ctx.getSignal();
    const accountChanged = trackAccount(ctx);
    // Each send without a connected AI provider shows the setup again.
    // The client holds the provider connections and keeps them live, so a
    // connected one sends at once; a failed request still shows its error.
    const providerCheck = hasCachedConnectedAIProvider(ctx.deps.globalLogic)
      ? { status: "connected" as const }
      : yield* Effect.tryPromise({
          try: () =>
            ctx
              .getInputs()
              .uiCapabilities.aiRuntime.checkAISubscriptionSetupIfMissing(
                ctx.deps.globalLogic,
                { signal },
              ),
          catch: (error) => error,
        });
    if (signal.aborted || accountChanged()) return false;
    if (providerCheck.status === "setup-shown") {
      return false;
    }
    if (providerCheck.status === "error") {
      if (!providerCheck.alreadyCaptured) {
        reportChatError(ctx, providerCheck.error, {
          context: "AI chat provider connection check failed",
          errorClass: "red",
        });
      }
      ctx.setState({
        loadState: "error",
        sendMessageError: providerCheck.message,
      });
      return false;
    }
    return true;
  });
}
