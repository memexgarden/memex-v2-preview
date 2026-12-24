import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { extractHttpUrls } from "@/features/ai-chat/utils/extract-http-urls";
import { extractReferencesFromTiptapJSON } from "@app/common/features/core/utils/content/extract-references-from-tiptap";
import type {
  AIChatStreamRequest,
  AIChatStreamEvent,
  AgentChatBackgroundEvent,
} from "../logic/types";
import type { RpcEvent } from "@/features/web-extension-rpc/types";
import { AI_CHAT_RESPONSE_VOICE_INSTRUCTIONS } from "@app/common/features/ai-chat/utils/constants";
import {
  MEMEX_AI_CHAT_BEHAVIOR_INSTRUCTIONS,
  MEMEX_AI_CHAT_BEHAVIOR_PROFILE_VERSION,
} from "@/features/ai-chat/utils/behavior-instructions";
import type {
  AgentSource,
  AgentSourceAnnotation,
} from "@app/common/features/page-interactions/handlers/types";
import { createMemexSourcePackets } from "@app/common/features/core/utils/ai/memex-source-packets";
import {
  AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
  type AiExecution,
  type AiExecutionEvent,
} from "@app/common/features/ai-runtime/services/types";
import {
  toAgentRun,
  toAgentRunEvent,
} from "@app/common/features/core/utils/agent-actions/agent-run-bridge";
import { type AiRuntimeSourcePacket } from "@app/common/features/ai-runtime/types";
import { createProviderRuntimeModelSelectionValue } from "./model-selection";
import {
  consumeAsyncIterable,
  readStreamTermination,
  runViewerTask,
  type ActiveChatStreamSession,
} from "./chat-stream-lifecycle";
import { extractPlainTextFromEditorNode } from "./chat-message-helpers";
import { AUTHENTICATION_REQUIRED_ERROR_CODE } from "../utils/ai-chat-model-source";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import {
  addSteeredMessage,
  applyAgentStreamMessage,
} from "./ai-chat-agent-activity";
import { resolveProviderRuntimeConnectionId } from "./ai-chat-provider-models";
import { normalizeRuntimeReferenceId } from "./ai-chat-references";
import {
  USER_STOPPED_RESPONSE_MESSAGE,
  canStoppedSessionUpdateView,
  cancelExecutionForSession,
  clearActiveProviderExecutionIfMatches,
  closeProviderIteratorForSession,
  ensureSessionActiveOrThrowStop,
  isActiveStreamSession,
  setActiveProviderExecution,
} from "./ai-chat-stream-sessions";
import {
  getLiveGlobalState,
  getSendableChatModelId,
} from "./ai-chat-view-source";

export type AIChatProviderRuntimeChatContext = Pick<
  AIChatOperationContext,
  | "aiChatSettings"
  | "deps"
  | "fields"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "getViewSource"
  | "hasValidOpenRouterApiKey"
  | "loadOpenRouterFavoriteModelDetails"
  | "resolveContentEntityByAnyId"
  | "setState"
>;

export async function runAgentChat(
  ctx: AIChatProviderRuntimeChatContext,
  session: ActiveChatStreamSession,
  request: AIChatStreamRequest,
  callbacks: {
    onExecutionAccepted?: (execution: AiExecution) => Promise<void>;
    onEvent: (event: AIChatStreamEvent) => void;
  },
): Promise<void> {
  // Read here, inside performStream, so a missing model shows on the reply.
  const model = getSendableChatModelId(ctx);
  const connectionWait = await runViewerTask({
    name: "aiChatResolveProviderConnection",
    signal: session.viewSignal,
    deps: ctx.deps,
    work: () => runBoundaryEffect(resolveProviderRuntimeConnectionId(ctx)),
  });
  if (connectionWait.kind === "interrupted") {
    if (readStreamTermination(session) === "explicit-stop") {
      throw new Error(USER_STOPPED_RESPONSE_MESSAGE);
    }
    return;
  }
  await runProviderRuntimeChat(
    ctx,
    session,
    { ...request, model },
    connectionWait.value,
    callbacks,
  );
}

function followExecution(
  ctx: Pick<AIChatOperationContext, "deps">,
  session: ActiveChatStreamSession,
  {
    executionId,
    onEvent,
  }: {
    executionId: string;
    onEvent: (event: AiExecutionEvent) => "stop" | void;
  },
): Promise<"completed" | "interrupted"> {
  return consumeAsyncIterable({
    name: "aiChatProviderStream",
    iterable: ctx.deps.bgModules.aiExecutions.streamExecution(
      executionId,
      {},
      { timeoutMs: 0, signal: session.viewSignal },
    ),
    signal: session.viewSignal,
    deps: ctx.deps,
    onIterator: (iterator) => {
      session.providerIterator = iterator;
    },
    onItem: onEvent,
  });
}

async function runProviderRuntimeChat(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "deps"
    | "fields"
    | "getInputs"
    | "getSignal"
    | "getState"
    | "resolveContentEntityByAnyId"
    | "setState"
  >,
  session: ActiveChatStreamSession,
  request: AIChatStreamRequest,
  connectionId: string,
  callbacks: {
    onExecutionAccepted?: (execution: AiExecution) => Promise<void>;
    onEvent: (event: AIChatStreamEvent) => void;
  },
): Promise<void> {
  const startedAt = performance.now();
  const isCurrentRequest = () => isActiveStreamSession(ctx, session);
  const userId = getLiveGlobalState(ctx).user?.id;
  if (!userId) throw new Error("Provider runtime requires a signed-in user");
  const model = ctx.getState().providerRuntimeModelId;
  if (!model) {
    throw new Error("No model is selected for this AI provider.");
  }
  const provider =
    ctx
      .getState()
      .providerRuntimeConnections.find(
        (connection) => connection.id === connectionId,
      )?.provider ??
    ctx.aiChatSettings().config.providerRuntime.connections[connectionId]
      ?.provider;
  if (!provider) {
    throw new Error("The selected AI model has no connected provider.");
  }
  const { referenceContentIds } = extractReferencesFromTiptapJSON({
    content: request.editorContentJson.content ?? [],
  });
  const unsavedReferenceIds = new Set(
    request.unsavedReferences?.map(
      (reference) => reference.clientReferenceId,
    ) ?? [],
  );
  const selectedContentIds = getAgentSelectedContentIds(request).map(
    (contentId) => {
      const entity = ctx.resolveContentEntityByAnyId(contentId);
      const targetId = (entity as { target_id?: unknown } | undefined)
        ?.target_id;
      return entity?.type === "selector" && typeof targetId === "string"
        ? normalizeRuntimeReferenceId(ctx, targetId)
        : normalizeRuntimeReferenceId(ctx, contentId);
    },
  );
  const preparationId = request.userActionId;
  const unsubscribePreparationEvents = ctx.deps.bgModules.aiChat.events.listen(
    (rpcEvent: AgentChatBackgroundEvent | RpcEvent) => {
      const event = (
        rpcEvent.type === "RPC_EVENT" ? rpcEvent.args[0] : rpcEvent
      ) as AgentChatBackgroundEvent;
      if (
        event.type === "referencePreparationTranscribingPostVideo" &&
        event.preparationId === preparationId &&
        isCurrentRequest()
      ) {
        ctx.setState({
          transcribingPostVideoPreparationId: preparationId,
        });
      }
    },
  );
  // Reference enrichment can persist unsaved sources and transcribe long
  // recordings; never attach the view signal to submitted work.
  const sourcePreparation = await ctx.deps.bgModules.aiChat
    .prepareProviderRuntimeReferences(
      {
        preparationId,
        selectedContentIds,
        selectedUnsavedReferenceIds: [
          ...new Set([
            ...referenceContentIds.filter((id) => unsavedReferenceIds.has(id)),
            ...(request.unsavedReferences ?? [])
              .filter((reference) => reference.isCurrentPage)
              .map((reference) => reference.clientReferenceId),
          ]),
        ],
        unsavedReferences: request.unsavedReferences ?? [],
        sourceUrls: extractHttpUrls(
          extractPlainTextFromEditorNode(request.editorContentJson),
        ),
      },
      { timeoutMs: 0 },
    )
    .finally(() => {
      unsubscribePreparationEvents();
      if (ctx.getState().transcribingPostVideoPreparationId === preparationId) {
        ctx.setState({
          transcribingPostVideoPreparationId: null,
        });
      }
    });
  const referencesPreparedAt = performance.now();
  if (!ensureSessionActiveOrThrowStop(ctx, session)) {
    return;
  }
  callbacks.onEvent({
    type: "references",
    references: sourcePreparation.contentEntities,
  });
  const sourcePackets = await buildProviderSourcePackets(
    sourcePreparation.sources,
    sourcePreparation.annotations,
  );
  if (
    !ensureSessionActiveOrThrowStop(ctx, session) ||
    ctx.getSignal().aborted
  ) {
    return;
  }
  const executionId = generateUUID();
  const execution = await ctx.deps.bgModules.aiExecutions.startExecution({
    version: 1,
    sourceEffectsProtocolVersion: AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
    executionId,
    userId,
    taskKind: "chat",
    conversationRestart: request.conversationRestart,
    input: { type: "text", text: getAgentPrompt(request) },
    instructionProfile: {
      id: "memex_ai_chat",
      version: MEMEX_AI_CHAT_BEHAVIOR_PROFILE_VERSION,
      instructions: [
        "Answer as the Memex AI assistant. Use the supplied sources and the available provider-native tools when useful.",
        AI_CHAT_RESPONSE_VOICE_INSTRUCTIONS,
        MEMEX_AI_CHAT_BEHAVIOR_INSTRUCTIONS,
        "For an uncertain or broad Memex library search, use the Memex read tool with the path library.multi_search for lightweight iterative discovery, then use library.inspect_contents only for the selected candidates whose source detail is needed.",
        "The Memex read and write tools are already available directly. Both take the path of an action and its input; read also lists the sections and the actions of a section. Do not inspect ALL_TOOLS or use exec to locate them. Supplied full-content Memex source chunks satisfy retrieval, including transcripts; answer directly from them when they contain the requested information. Use the gateway only when additional data or a product action is needed. When a link has no supplied full content, use the Memex gateway to retrieve it before answering. For an already-saved exact URL needing retrieval, prefer library.get_saved_content_by_url. If a Memex lookup is needed, wait for it to complete and ground the answer in the returned data. For missing transcripts, use Memex to retrieve the transcript, and do not use shell commands, browser tools, direct downloads, scraping tools, or third-party transcription as a substitute. If Memex cannot return the requested content, explain that limitation instead of attempting another retrieval method, unless the user explicitly asked for outside research; then follow the outside research rule.",
        ctx.aiChatSettings().config.masterPrompt?.trim(),
      ]
        .filter(Boolean)
        .join("\n\n"),
    },
    sourcePackets,
    workspace: { files: [] },
    toolPolicy: { approval: "writes_and_external" },
    mcpPolicy: { memexGatewayEnabled: true, servers: [] },
    resultContract: { type: "text" },
    metadata: {
      memexThreadId: request.threadId,
      source: "agent-chat",
      providerChatSourceEffects: {
        contentEntityIds: [
          ...sourcePreparation.contentEntityIds,
          ...sourcePreparation.selectorContentEntityIds,
        ],
        contentProcessingRequestIds:
          sourcePreparation.contentProcessingRequestIds,
      },
      model: createProviderRuntimeModelSelectionValue(provider, model),
      ...(request.thinkingLevel
        ? { thinkingLevel: request.thinkingLevel }
        : {}),
      speed: request.speed ?? "standard",
      webSearch: request.includeWebResults !== false,
    },
  });
  const executionStartedAt = performance.now();
  session.providerExecutionId = execution.id;
  if (readStreamTermination(session) === "explicit-stop") {
    await cancelExecutionForSession(ctx, session, execution.id);
    if (
      session.preservePartialResponse &&
      canStoppedSessionUpdateView(ctx, session) &&
      request.threadId === ctx.getState().threadId
    ) {
      applyAgentStreamMessage(ctx, { run: toAgentRun(execution) });
      await callbacks.onExecutionAccepted?.(execution);
    }
    throw new Error(USER_STOPPED_RESPONSE_MESSAGE);
  }
  if (!isCurrentRequest()) {
    return;
  }
  setActiveProviderExecution(ctx, execution);
  applyAgentStreamMessage(ctx, { run: toAgentRun(execution) });
  await callbacks.onExecutionAccepted?.(execution);
  if (readStreamTermination(session) === "explicit-stop") {
    await cancelExecutionForSession(ctx, session, execution.id);
    throw new Error(USER_STOPPED_RESPONSE_MESSAGE);
  }
  if (!isCurrentRequest()) {
    return;
  }
  const recordFirstTokenLatency = () => {
    ctx.deps.services.logger.warn("[AskAI] first_token_latency", {
      executionId: execution.id,
      provider,
      referencePreparationMs: Math.round(referencesPreparedAt - startedAt),
      executionStartMs: Math.round(executionStartedAt - referencesPreparedAt),
      elapsedMs: Math.round(performance.now() - startedAt),
    });
  };
  let completed = false;
  let canPause = false;
  let hasProviderError = false;
  let streamedText = "";
  const handleProviderEvent = (event: AiExecutionEvent): "stop" | void => {
    if (!ensureSessionActiveOrThrowStop(ctx, session)) {
      return "stop";
    }
    const agentRunEvent = toAgentRunEvent(execution, event);
    if (agentRunEvent) {
      applyAgentStreamMessage(ctx, { event: agentRunEvent });
    }
    if (event.type === "user_message" && event.input.type === "text") {
      addSteeredMessage(ctx, String(request.messageId + 1), {
        id: event.id,
        text: event.input.text,
      });
      return;
    }
    if (event.type === "reasoning_delta" && event.text) {
      callbacks.onEvent({ type: "reasoning", content: event.text });
      return;
    }
    if (event.type === "message_delta" && event.text) {
      if (!streamedText) recordFirstTokenLatency();
      streamedText += event.text;
      ctx.setState({ connectionStatus: "streaming" });
      callbacks.onEvent({ type: "content", content: event.text });
      return;
    }
    if (event.type === "message_reset") {
      if (streamedText) {
        streamedText = "";
        callbacks.onEvent({ type: "reset" });
      }
      return;
    }
    if (event.type === "message_completed" && event.text) {
      completed = true;
      if (!streamedText) {
        recordFirstTokenLatency();
        streamedText = event.text;
        callbacks.onEvent({ type: "content", content: event.text });
      } else if (streamedText !== event.text) {
        streamedText = event.text;
        callbacks.onEvent({ type: "reset" });
        callbacks.onEvent({ type: "content", content: event.text });
      }
      clearActiveProviderExecutionIfMatches(ctx, execution.id);
      ctx.fields.lastAuthFailureProvider = null;
      ctx.setState({ connectionStatus: "idle" });
      callbacks.onEvent({
        type: "complete",
        threadId: request.threadId,
        assistantMessageId: request.messageId + 1,
        nextDraftMessageId: request.messageId + 2,
        hydratedUserContentEntityIds: sourcePreparation.contentEntityIds,
        hydratedReferenceIdMap: sourcePreparation.hydratedReferenceIdMap,
      });
      return "stop";
    }
    if (event.type === "approval_requested") {
      canPause = true;
      ctx.fields.providerApprovalExecutionIds.set(
        event.approval.id,
        execution.id,
      );
      return;
    }
    if (event.type === "input_requested") {
      canPause = true;
      callbacks.onEvent({
        type: "content",
        content: event.request.question,
      });
      return;
    }
    if (event.type === "error") {
      hasProviderError = true;
      clearActiveProviderExecutionIfMatches(ctx, execution.id);
      if (event.error.code === AUTHENTICATION_REQUIRED_ERROR_CODE) {
        ctx.fields.lastAuthFailureProvider = provider;
      }
      callbacks.onEvent({
        error: event.error.message,
        ...(event.error.code ? { errorCode: event.error.code } : {}),
      });
      return;
    }
    if (event.type === "completed") {
      completed = true;
      clearActiveProviderExecutionIfMatches(ctx, execution.id);
      ctx.fields.lastAuthFailureProvider = null;
      callbacks.onEvent({
        type: "complete",
        threadId: request.threadId,
        assistantMessageId: request.messageId + 1,
        nextDraftMessageId: request.messageId + 2,
        hydratedUserContentEntityIds: sourcePreparation.contentEntityIds,
        hydratedReferenceIdMap: sourcePreparation.hydratedReferenceIdMap,
      });
    }
  };
  let streamOutcome: "completed" | "interrupted";
  try {
    streamOutcome = await followExecution(ctx, session, {
      executionId: execution.id,
      onEvent: handleProviderEvent,
    });
  } finally {
    closeProviderIteratorForSession(ctx, session);
    clearActiveProviderExecutionIfMatches(ctx, execution.id);
  }
  if (
    streamOutcome === "interrupted" ||
    !ensureSessionActiveOrThrowStop(ctx, session)
  ) {
    if (readStreamTermination(session) === "explicit-stop") {
      throw new Error(USER_STOPPED_RESPONSE_MESSAGE);
    }
    return;
  }
  if (!completed && !canPause && !hasProviderError) {
    callbacks.onEvent({
      error:
        "Provider runtime stream ended before a terminal event. Please retry.",
    });
  } else if (!completed && canPause) {
    callbacks.onEvent({
      type: "complete",
      threadId: request.threadId,
      assistantMessageId: request.messageId + 1,
      nextDraftMessageId: request.messageId + 2,
      hydratedUserContentEntityIds: sourcePreparation.contentEntityIds,
      hydratedReferenceIdMap: sourcePreparation.hydratedReferenceIdMap,
    });
  }
}

async function buildProviderSourcePackets(
  sources: AgentSource[],
  annotations: AgentSourceAnnotation[],
): Promise<AiRuntimeSourcePacket[]> {
  return (
    sources.length
      ? await createMemexSourcePackets({
          sources,
          annotations,
        })
      : []
  ).sort((left, right) => left.id.localeCompare(right.id));
}

function getAgentPrompt(request: AIChatStreamRequest): string {
  const prompt = extractPlainTextFromEditorNode(request.editorContentJson)
    .trim()
    .replace(/^User Request:\s*/i, "");
  return prompt || "Continue.";
}

function getAgentSelectedContentIds(request: AIChatStreamRequest): string[] {
  const { referenceContentIds } = extractReferencesFromTiptapJSON({
    content: request.editorContentJson.content ?? [],
  });
  const unsavedReferenceIds = new Set(
    request.unsavedReferences?.map(
      (reference) => reference.clientReferenceId,
    ) ?? [],
  );
  return [
    ...new Set([
      ...referenceContentIds.filter(
        (contentId) => !unsavedReferenceIds.has(contentId),
      ),
      ...(request.additionalSelectedContentIds ?? []),
    ]),
  ];
}
