import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { isAskAIGlobalDebugOverrideEnabled } from "./debug";
import type { AIChatLogicProps } from "./ai-chat-logic-types";
import { deriveAIChatAuthGateState } from "../utils/ai-chat-initial-state";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { clearAccountChat } from "./ai-chat-account-content";
import { syncAgentActivityClock } from "./ai-chat-agent-activity";
import {
  loadModelsForCurrentRuntime,
  loadModelsForCurrentRuntimeEffect,
} from "./ai-chat-provider-models";
import { startThreadReads, trackAccount } from "./ai-chat-read-scope";
import { handleSendMessageError } from "./ai-chat-send-errors";
import { sendMessage } from "./ai-chat-send-message";
import { detachActiveStream } from "./ai-chat-stream-sessions";
import {
  createNewThread,
  createNewThreadWithConfirmation,
} from "./ai-chat-thread-creation";
import { fetchAllThreads } from "./ai-chat-thread-history-sidebar";
import {
  applyLoadedThreadEntities,
  loadThread,
} from "./ai-chat-thread-loading";
import {
  getLiveGlobalState,
  isDebugAskAIEnabled,
  selectedModelSource,
} from "./ai-chat-view-source";

export type AIChatInitializationContext = Pick<
  AIChatOperationContext,
  | "aiChatSettings"
  | "continueReadOnlyThreadInNewThread"
  | "defaultChatModel"
  | "deps"
  | "events"
  | "executeTask"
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
  | "listen"
  | "loadOpenRouterFavoriteModelDetails"
  | "loadSelectedModelMetadata"
  | "openRouterApiKey"
  | "openRouterSelectedModelIds"
  | "plugins"
  | "registerCleanup"
  | "resolveContentEntityByAnyId"
  | "selectedModelSelection"
  | "selectedThinkingLevel"
  | "sendNextQueuedFollowUpMessage"
  | "setState"
  | "waitForInitialization"
>;

export function applyChatInputs(
  ctx: Pick<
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
    | "plugins"
    | "resolveContentEntityByAnyId"
    | "setState"
  >,
  previous: AIChatLogicProps,
): void {
  syncAuthGateFromGlobalState(ctx, {
    user: ctx.getInputs().hasUser ? true : null,
    hasAuthSession: ctx.getInputs().hasAuthSession,
  });
  if (
    ctx.getInputs().controlledThreadHistorySidebarIsOpen === true &&
    previous.controlledThreadHistorySidebarIsOpen !== true
  ) {
    fetchAllThreads(ctx);
  }
  const sharedThreadEntities = ctx.getInputs().sharedThreadEntities;
  if (
    sharedThreadEntities?.length &&
    sharedThreadEntities !== previous.sharedThreadEntities
  ) {
    void runBoundaryEffect(
      syncSharedThreadEntities(ctx, {
        entities: sharedThreadEntities,
        readOnly: ctx.getInputs().readOnly === true,
      }),
    );
  }
}

function syncAuthGateFromGlobalState(
  ctx: Pick<AIChatOperationContext, "deps" | "getState" | "setState">,
  globalState: Parameters<
    typeof deriveAIChatAuthGateState
  >[0] = getLiveGlobalState(ctx),
): void {
  const authGateState = deriveAIChatAuthGateState(globalState);
  if (ctx.getState().authGateState === authGateState) {
    return;
  }

  ctx.setState({ authGateState });
}

export function releaseChatView(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "fields" | "getState" | "plugins" | "setState"
  >,
): void {
  detachActiveStream(ctx);
  ctx.plugins.voiceInputs.cancelRecordings();
  if (ctx.fields.highlightedMessageTimer) {
    clearTimeout(ctx.fields.highlightedMessageTimer);
    ctx.fields.highlightedMessageTimer = undefined;
  }
  if (ctx.fields.agentActivityClock != null) {
    cancelAnimationFrame(ctx.fields.agentActivityClock);
    ctx.fields.agentActivityClock = null;
  }
}

export async function startAIChatView(ctx: AIChatInitializationContext) {
  const signal = ctx.getSignal();
  // Reconcile viewer-only streaming flags if cleanup detached a stream
  // while the Logic was closed and unable to commit setState.
  if (
    ctx.fields.activeStreamSession == null &&
    (ctx.getState().isStreaming ||
      ctx.getState().activeRunSupportsSteering ||
      ctx.getState().streamingMarkdown != null ||
      ctx.getState().streamingReasoning != null ||
      ctx.getState().streamingStage != null)
  ) {
    ctx.setState({
      isStreaming: false,
      activeRunSupportsSteering: false,
      streamingMarkdown: null,
      streamingReasoning: null,
      streamingStage: null,
      ...(ctx.getState().loadState === "running"
        ? { loadState: "pristine" }
        : {}),
    });
  }
  syncAgentActivityClock(ctx, ctx.getState());
  watchChatAccount(ctx);
  applyChatInputs(ctx, ctx.getInputs());
  // The dashboard defers the settings refresh, which brings the live AI
  // provider connections, until an AI surface opens.
  void ctx.deps.globalLogic.plugins.settings.refreshDeferredSettings();
  if (ctx.getInputs().disableThreadBootstrap) {
    return;
  }
  ctx.fields.initializePromise = ctx.executeTask("initialize", () =>
    Effect.try({
      try: () => initializeAIChat(ctx),
      catch: (error) => error,
    }).pipe(
      Effect.flatten,
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          ctx.setState({
            loadState: "error",
            threadLoadState: "error",
            threadLoadError:
              error instanceof Error ? error.message : String(error),
          });
          ctx.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: { context: "Initialize AI chat", errorClass: "red" },
          });
        }),
      ),
    ),
  );
  await ctx.fields.initializePromise;
  if (
    !signal.aborted &&
    ctx.getInputs().controlledThreadHistorySidebarIsOpen === true &&
    ctx.plugins.threadHistory.state.sections.allChats.loadState === "pristine"
  ) {
    fetchAllThreads(ctx);
  }
}

function watchChatAccount(ctx: AIChatInitializationContext): void {
  let accountChanged = trackAccount(ctx);
  let stoppedReads: StoppedReads | null = null;
  ctx.registerCleanup(
    ctx.deps.globalLogic.subscribe(() => {
      if (accountChanged()) {
        accountChanged = trackAccount(ctx);
        stoppedReads = stopAccountReads(ctx);
      }
      if (!stoppedReads || !getLiveGlobalState(ctx).user) return;
      const { threadReads, loadingThreadId, targetMessageId } = stoppedReads;
      stoppedReads = null;
      if (ctx.getInputs().controlledThreadHistorySidebarIsOpen === true) {
        fetchAllThreads(ctx);
      }
      // Another thread opened after the sign-out and started its own reads.
      if (threadReads !== ctx.fields.threadReads) return;
      if (loadingThreadId) {
        void loadThread(ctx, loadingThreadId, { targetMessageId });
      } else {
        void loadModelsForCurrentRuntime(ctx, {
          cachedOnly: true,
          connectionsFromSettings: true,
        });
      }
    }),
  );
}

/** What the next account reads again after a sign-out or account change. */
interface StoppedReads {
  threadReads: AbortSignal;
  loadingThreadId: string | undefined;
  targetMessageId: number | undefined;
}

function stopAccountReads(ctx: AIChatInitializationContext): StoppedReads {
  const { loadingThreadId, targetMessageId, availableModelsLoadState } =
    ctx.getState();
  detachActiveStream(ctx);
  const threadReads = startThreadReads(ctx);
  ctx.fields.defaultSelectionRequest.cancel();
  ctx.fields.availableModelsRequest.cancel();
  ctx.setState({
    defaultChatSelection: undefined,
    defaultChatSelectionError: null,
    openRouterKeyDraft: "",
    openRouterKeySaveState: "pristine",
    openRouterKeySaveError: null,
    openRouterKeyMutationResult: null,
    openRouterKeyOptimisticStatus: null,
    availableModelsLoadError: null,
    ...(availableModelsLoadState !== "success"
      ? { availableModelsLoadState: "pristine" }
      : {}),
    ...(loadingThreadId
      ? { loadingThreadId: undefined, threadLoadState: "pristine" }
      : {}),
  });
  clearAccountChat(ctx, { isThreadLoading: loadingThreadId !== undefined });
  return { threadReads, loadingThreadId, targetMessageId };
}

function initializeAIChat(
  ctx: Pick<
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
    | "listen"
    | "loadOpenRouterFavoriteModelDetails"
    | "loadSelectedModelMetadata"
    | "openRouterApiKey"
    | "openRouterSelectedModelIds"
    | "plugins"
    | "resolveContentEntityByAnyId"
    | "selectedModelSelection"
    | "selectedThinkingLevel"
    | "sendNextQueuedFollowUpMessage"
    | "setState"
    | "waitForInitialization"
  >,
) {
  const signal = ctx.getSignal();
  const threadId = ctx.getState().threadId || ctx.getInputs().agentSessionId;
  // The debug preference only turns on debug logs, so the model and
  // thread setup below do not wait for it.
  void ctx.deps.bgModules.aiChat.isDebugAskAIEnabled().then(
    (persistedDebugAskAIEnabled) => {
      if (signal.aborted) return;
      ctx.setState({
        debugAskAIEnabled:
          persistedDebugAskAIEnabled || isAskAIGlobalDebugOverrideEnabled(),
      });
      if (isDebugAskAIEnabled(ctx)) {
        ctx.deps.services.logger.debug(
          "[AskAI][ai-chat-logic] initialize:start",
          {
            threadId: ctx.getState().threadId,
            agentSessionId: ctx.getInputs().agentSessionId,
            disableThreadBootstrap: ctx.getInputs().disableThreadBootstrap,
            messages: ctx.getState().messages.map((message) => ({
              id: message.id,
              role: message.llmMessage?.role ?? "draft",
            })),
          },
        );
      }
    },
    (error: unknown) => {
      if (signal.aborted) return;
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "Failed to load Ask AI debug preference",
          errorClass: "yellow",
        },
      });
    },
  );
  syncAuthGateFromGlobalState(ctx);

  ctx.listen(ctx.getInputs().events, async (event: ExtUIEvent) => {
    if (event.type === "newAgentChatSession") {
      if (event.skipConfirmation) {
        await createNewThread(ctx);
      } else {
        await createNewThreadWithConfirmation(ctx);
      }
    }
    if (event.type === "sendAgentChatMessage") {
      void (async () => {
        if (event.providerRuntimeConnectionId) {
          ctx.setState({
            threadRuntime: "provider",
            selectedModelSource: {
              type: "provider_runtime",
              connectionId: event.providerRuntimeConnectionId,
            },
            providerRuntimeConnectionId: event.providerRuntimeConnectionId,
            providerRuntimeModelId: undefined,
          });
        }
        await sendMessage(ctx, 1, {
          bypassAuthGate: event.bypassAuthGate,
          bypassClientActionGate: event.bypassClientActionGate,
        });
      })().catch((error) =>
        handleSendMessageError(
          ctx,
          error,
          "Agent chat send message event failed",
        ),
      );
    }
    if (
      (event.type === "openRoute" ||
        event.type === "dashboardRouteRequested") &&
      event.route === "agent-chat" &&
      (event.agentSessionId || event.threadId)
    ) {
      loadThread(ctx, event.agentSessionId ?? event.threadId!, {
        targetMessageId: event.messageId,
      });
    }
    if (
      event.type === "sidebarOpen" &&
      event.route === "agent-chat" &&
      (event.agentSessionId || event.threadId)
    ) {
      loadThread(ctx, event.agentSessionId ?? event.threadId!, {
        targetMessageId: event.messageId,
      });
    }
  });

  const sharedThreadEntities = ctx.getInputs().sharedThreadEntities;
  if (sharedThreadEntities?.length) {
    return applyLoadedThreadEntities(ctx, {
      entities: sharedThreadEntities,
      readOnly: ctx.getInputs().readOnly === true,
    });
  }

  if (ctx.getInputs().disableThreadBootstrap) {
    return loadModelsForCurrentRuntimeEffect(ctx, { cachedOnly: true });
  }

  if (threadId) {
    return Effect.tryPromise({
      try: () => loadThread(ctx, threadId),
      catch: (error) => error,
    });
  }

  return loadModelsForCurrentRuntimeEffect(ctx, {
    connectionsFromSettings: true,
  });
}

export async function waitForInitialization(
  ctx: Pick<AIChatOperationContext, "fields">,
): Promise<void> {
  if (ctx.fields.initializePromise) {
    await ctx.fields.initializePromise;
  }
}

function syncSharedThreadEntities(
  ctx: Pick<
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
  >,
  params: {
    entities: ContentEntity[];
    readOnly: boolean;
  },
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    startThreadReads(ctx);
    detachActiveStream(ctx);
    return applyLoadedThreadEntities(ctx, params);
  });
}
