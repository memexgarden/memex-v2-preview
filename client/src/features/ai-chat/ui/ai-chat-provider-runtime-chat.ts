import { Effect, Option } from "effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { extractHttpUrls } from "@/features/ai-chat/utils/extract-http-urls";
import { extractReferencesFromTiptapJSON } from "@app/common/features/core/utils/content/extract-references-from-tiptap";
import type {
  AIChatStreamRequest,
  AIChatStreamEvent,
  AgentChatBackgroundEvent,
  ProviderRuntimeChatStart,
} from "../logic/types";
import type { RpcEvent } from "@/features/web-extension-rpc/types";
import { AI_CHAT_RESPONSE_VOICE_INSTRUCTIONS } from "@app/common/features/ai-chat/utils/constants";
import {
  MEMEX_AI_CHAT_BEHAVIOR_INSTRUCTIONS,
  MEMEX_AI_CHAT_BEHAVIOR_PROFILE_VERSION,
} from "@/features/ai-chat/utils/behavior-instructions";
import { AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION } from "@app/common/features/ai-runtime/services/types";
import { toAgentRun } from "@app/common/features/core/utils/agent-actions/agent-run-bridge";
import { createProviderRuntimeModelSelectionValue } from "./model-selection";
import {
  readStreamTermination,
  viewerTaskEffect,
  type ActiveChatStreamSession,
} from "./chat-stream-lifecycle";
import { extractPlainTextFromEditorNode } from "./chat-message-helpers";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { applyAgentStreamMessage } from "./ai-chat-agent-activity";
import {
  ensureSessionActive,
  followProviderRun,
  responseStopped,
  type AIChatReplyCallbacks,
} from "./ai-chat-provider-run-reply";
import {
  getAgentPrompt,
  getAgentSelectedContentIds,
} from "./ai-chat-provider-request";
import { resolveProviderRuntimeConnectionId } from "./ai-chat-provider-models";
import { normalizeRuntimeReferenceId } from "./ai-chat-references";
import {
  cancelExecutionForSession,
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

export function runAgentChatEffect(
  ctx: AIChatProviderRuntimeChatContext,
  session: ActiveChatStreamSession,
  request: AIChatStreamRequest,
  callbacks: AIChatReplyCallbacks,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    // Read here, inside performStream, so a missing model shows on the reply.
    const model = yield* Effect.try({
      try: () => getSendableChatModelId(ctx),
      catch: (error) => error,
    });
    const connectionId = yield* viewerTaskEffect(
      session.viewSignal,
      resolveProviderRuntimeConnectionId(ctx),
    );
    if (Option.isNone(connectionId)) {
      if (readStreamTermination(session) === "explicit-stop") {
        return yield* responseStopped;
      }
      return;
    }
    yield* runProviderRuntimeChat(
      ctx,
      session,
      { ...request, model },
      connectionId.value,
      callbacks,
    );
  });
}

function runProviderRuntimeChat(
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
  callbacks: AIChatReplyCallbacks,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const startedAt = performance.now();
    const isCurrentRequest = () => isActiveStreamSession(ctx, session);
    const emit = (event: AIChatStreamEvent) =>
      Effect.try({
        try: () => callbacks.onEvent(event),
        catch: (error) => error,
      });
    const userId = getLiveGlobalState(ctx).user?.id;
    if (!userId) {
      return yield* Effect.fail(
        new Error("Provider runtime requires a signed-in user"),
      );
    }
    const model = ctx.getState().providerRuntimeModelId;
    if (!model) {
      return yield* Effect.fail(
        new Error("No model is selected for this AI provider."),
      );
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
      return yield* Effect.fail(
        new Error("The selected AI model has no connected provider."),
      );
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
    const unsubscribePreparationEvents =
      ctx.deps.bgModules.aiChat.events.listen(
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
    const executionId = generateUUID();
    session.submittedExecutionId = executionId;
    // The background saves the references and starts the run. Never attach the
    // view signal, because the message must also go out when the view closes.
    const startChat = (input: ProviderRuntimeChatStart) =>
      (session.startedChat = ctx.deps.bgModules.aiChat.startProviderRuntimeChat(
        input,
        { timeoutMs: 0 },
      ));
    const started = yield* Effect.tryPromise({
      try: () =>
        startChat({
          references: {
            preparationId,
            selectedContentIds,
            selectedUnsavedReferenceIds: [
              ...new Set([
                ...referenceContentIds.filter((id) =>
                  unsavedReferenceIds.has(id),
                ),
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
          execution: {
            version: 1,
            sourceEffectsProtocolVersion:
              AI_EXECUTION_SOURCE_EFFECTS_PROTOCOL_VERSION,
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
            workspace: { files: [] },
            toolPolicy: { approval: "writes_and_external" },
            mcpPolicy: { memexGatewayEnabled: true, servers: [] },
            resultContract: { type: "text" },
            metadata: {
              memexThreadId: request.threadId,
              source: "agent-chat",
              model: createProviderRuntimeModelSelectionValue(provider, model),
              ...(request.thinkingLevel
                ? { thinkingLevel: request.thinkingLevel }
                : {}),
              speed: request.speed ?? "standard",
              webSearch: request.includeWebResults !== false,
            },
          },
        }),
      catch: (error) => error,
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          unsubscribePreparationEvents();
          if (
            ctx.getState().transcribingPostVideoPreparationId === preparationId
          ) {
            ctx.setState({
              transcribingPostVideoPreparationId: null,
            });
          }
        }),
      ),
    );
    if (!started) return yield* responseStopped;
    const { execution, referencePreparationMs } = started;
    const executionStartedAt = performance.now();
    session.providerExecutionId = execution.id;
    if (readStreamTermination(session) === "explicit-stop") {
      yield* cancelExecutionForSession(ctx, session, execution.id);
      return yield* responseStopped;
    }
    if (!isCurrentRequest()) {
      return;
    }
    yield* emit({ type: "references", references: started.contentEntities });
    setActiveProviderExecution(ctx, execution);
    applyAgentStreamMessage(ctx, { run: toAgentRun(execution) });
    callbacks.onExecutionAccepted(execution);
    if (readStreamTermination(session) === "explicit-stop") {
      yield* cancelExecutionForSession(ctx, session, execution.id);
      return yield* responseStopped;
    }
    if (!isCurrentRequest()) {
      return;
    }
    const recordFirstTokenLatency = () => {
      ctx.deps.services.logger.warn("[AskAI] first_token_latency", {
        executionId: execution.id,
        provider,
        referencePreparationMs: Math.round(referencePreparationMs),
        executionStartMs: Math.round(
          executionStartedAt - startedAt - referencePreparationMs,
        ),
        elapsedMs: Math.round(performance.now() - startedAt),
      });
    };
    yield* followProviderRun(ctx, session, {
      execution,
      completion: {
        type: "complete",
        threadId: request.threadId,
        assistantMessageId: request.messageId + 1,
        nextDraftMessageId: request.messageId + 2,
        hydratedUserContentEntityIds: started.contentEntityIds,
        hydratedReferenceIdMap: started.hydratedReferenceIdMap,
      },
      onEvent: callbacks.onEvent,
      onFirstToken: recordFirstTokenLatency,
    });
  });
}
