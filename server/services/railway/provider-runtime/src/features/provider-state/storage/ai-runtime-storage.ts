import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionRequest,
  AiExecutionSessionBinding,
  AiExecutionResult,
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
} from "../../core/types";
import type { AgentRunEvent } from "@app/common/features/agent-runs/types";
import type {
  AiExecutionConversationTurn,
  AiExecutionStateChanges,
} from "@app/common/features/ai-runtime";
import type {
  ChatMessageEntity,
  ChatMessageJsonValue,
} from "@app/common/features/page-interactions/types";
import { convertMarkdownToEditorContent } from "@app/common/features/ai-chat/utils/markdown-to-editor-content";
import { applyCitationRootFallbacks } from "@app/common/features/ai-chat/utils/citation-root-fallback";
import { filterAuthorizedChatRootIds } from "@app/common/features/ai-chat/utils/reference-authorization";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { toAgentRunEvent } from "../../core/utils/common-runtime-values";
import { getChatThreadTitleFromInput } from "../utils/ai-runtime-helpers";
import {
  createConnection,
  decryptConnectionCredential,
  getAuthorizedConnectionOwners,
  getConnection,
  getConnectionCredential,
  listConnectedConnections,
  listConnections,
  replaceConnectionModelCatalog,
  revokeConnection,
  saveOpenRouterCredential,
  setConnectionValidation,
  type EncryptedDatabase,
} from "./connection-storage";
import {
  claimSubscriptionRefresh,
  connectCodexSubscription,
  releaseSubscriptionRefresh,
  requireSubscriptionReauthentication,
  saveSubscriptionCredential,
  updateSubscriptionAuthWork,
} from "./subscription-credential-storage";
import {
  deleteTaskPreference,
  getTaskPreference,
  getTaskSelectionContext,
  putTaskPreference,
} from "./task-preference-storage";
import { getRecord, requiredData, timestamp } from "../utils/ai-runtime-rows";
import type {
  AiRuntimeConnectionCredential,
  AiRuntimeEncryptedConnectionCredential,
  AiRuntimeTaskPreference,
  AiRuntimeTaskSelectionContext,
  ConversationRestartTarget,
  SubscriptionRefreshClaim,
  CreateConnectionParams,
  ReplaceModelCatalogParams,
  SaveOpenRouterCredentialParams,
  SetConnectionValidationParams,
  SaveSubscriptionCredentialParams,
  UpdateSubscriptionAuthWorkParams,
  ClaimSubscriptionRefreshParams,
  ReleaseSubscriptionRefreshParams,
  ConnectCodexSubscriptionParams,
  RequireReauthenticationParams,
  TaskPreferenceKey,
  PutTaskPreferenceParams,
  SessionRequestParams,
  ResolveConversationRestartParams,
  RestartConversationParams,
  RecentCheckpointsParams,
  CommitCheckpointParams,
  SessionLeaseParams,
  CreateExecutionParams,
  UpdateExecutionParams,
  StartExecutionAttemptParams,
  IssueMcpTokenParams,
  TerminalEventParams,
  AppendEventParams,
  CreateApprovalParams,
  DecideApprovalParams,
  CreateArtifactParams,
} from "../types";
import {
  createSession,
  resolveConversationRestart,
  restartConversation,
  resolveSession,
  getThreadSessionConnectionId,
  getSession,
  getRecentConnectionCheckpoints,
  commitCheckpoint,
  releaseSessionLease,
} from "./session-storage";
import {
  getExecutionIfExists,
  createExecution,
  getExecution,
  updateExecution,
  startExecutionAttempt,
  issueMcpToken,
  revokeMcpTokens,
} from "./execution-storage";
import {
  listEvents,
  hasTerminalEventThrough,
  appendEvent,
  createApproval,
  decideApproval,
  createArtifact,
} from "./execution-event-storage";

const HISTORY_PAGE_SIZE = 500;

function createAgentRunEventMessage(
  event: AgentRunEvent,
  threadId: string,
): ChatMessageEntity {
  const text =
    typeof event.payload.text === "string"
      ? event.payload.text
      : typeof event.payload.message === "string"
        ? event.payload.message
        : "";
  const isError = event.eventType === "error";
  const errorCode =
    isError && typeof event.payload.errorCode === "string"
      ? event.payload.errorCode
      : undefined;
  // A user-stopped run also ends with an error event, but it is not a
  // failure the conversation should show.
  const isConversationError = isError && errorCode !== "cancelled";
  const isToolStart = event.eventType === "tool_call_started";
  const isToolCompletion = event.eventType === "tool_call_completed";

  return {
    id: `run:${event.agentRunId}:event:${event.eventIndex}`,
    role: isError ? "assistant" : "signal",
    type: isError
      ? "text"
      : isToolStart
        ? "tool-call"
        : isToolCompletion
          ? "tool-result"
          : "signal",
    createdAt: event.createdAt,
    threadId,
    resourceId: event.userId,
    content: {
      format: 2,
      parts: [
        { type: "text", text },
        {
          type: "data-agent-event",
          event: event as unknown as ChatMessageJsonValue,
        },
      ],
      metadata: {
        memex: {
          agent_run_id: event.agentRunId,
          agent_event_id: event.id,
          agent_event_index: event.eventIndex,
          event_type: event.eventType,
          visibility: isConversationError ? "conversation" : "internal",
          ...(isConversationError
            ? {
                error: text,
                ...(errorCode ? { error_code: errorCode } : {}),
              }
            : {}),
          ...(isToolStart || isToolCompletion
            ? {
                tool_name:
                  typeof event.payload.toolName === "string"
                    ? event.payload.toolName
                    : undefined,
                tool_payload: event.payload as ChatMessageJsonValue,
              }
            : {
                payload: event.payload as ChatMessageJsonValue,
              }),
        },
      },
    },
  };
}

export class AiRuntimeStorage {
  private readonly database: EncryptedDatabase;

  constructor(
    private readonly db: SupabaseClient,
    private readonly encryption: RuntimeEncryption,
  ) {
    this.database = { db, encryption };
  }

  createConnection(
    params: CreateConnectionParams,
  ): Promise<AiRuntimeConnection> {
    return createConnection(this.database, params);
  }

  listConnections(userId: string): Promise<AiRuntimeConnection[]> {
    return listConnections(this.db, userId);
  }

  getTaskSelectionContext(
    params: TaskPreferenceKey,
  ): Promise<AiRuntimeTaskSelectionContext> {
    return getTaskSelectionContext(this.db, params);
  }

  decryptConnectionCredential(
    stored: AiRuntimeEncryptedConnectionCredential,
  ): AiRuntimeConnectionCredential {
    return decryptConnectionCredential(this.encryption, stored);
  }

  getConnection(
    userId: string,
    connectionId: string,
  ): Promise<AiRuntimeConnection> {
    return getConnection(this.db, userId, connectionId);
  }

  getAuthorizedConnectionOwners(
    connectionIds: string[],
  ): Promise<Map<string, string>> {
    return getAuthorizedConnectionOwners(this.db, connectionIds);
  }

  listConnectedConnections(
    afterId: string | undefined,
    limit: number,
  ): Promise<AiRuntimeConnection[]> {
    return listConnectedConnections(this.db, afterId, limit);
  }

  replaceConnectionModelCatalog(
    params: ReplaceModelCatalogParams,
  ): Promise<boolean> {
    return replaceConnectionModelCatalog(this.db, params);
  }

  getConnectionCredential(
    userId: string,
    connectionId: string,
  ): Promise<AiRuntimeConnectionCredential> {
    return getConnectionCredential(this.database, userId, connectionId);
  }

  saveSubscriptionCredential(
    params: SaveSubscriptionCredentialParams,
  ): Promise<void> {
    return saveSubscriptionCredential(this.database, params);
  }

  updateSubscriptionAuthWork(
    params: UpdateSubscriptionAuthWorkParams,
  ): Promise<number> {
    return updateSubscriptionAuthWork(this.database, params);
  }

  claimSubscriptionRefresh(
    params: ClaimSubscriptionRefreshParams,
  ): Promise<SubscriptionRefreshClaim> {
    return claimSubscriptionRefresh(this.db, params);
  }

  releaseSubscriptionRefresh(
    params: ReleaseSubscriptionRefreshParams,
  ): Promise<void> {
    return releaseSubscriptionRefresh(this.db, params);
  }

  connectCodexSubscription(
    params: ConnectCodexSubscriptionParams,
  ): Promise<AiRuntimeConnection> {
    return connectCodexSubscription(this.database, params);
  }

  requireSubscriptionReauthentication(
    params: RequireReauthenticationParams,
  ): Promise<void> {
    return requireSubscriptionReauthentication(this.db, params);
  }

  revokeConnection(userId: string, connectionId: string): Promise<void> {
    return revokeConnection(this.db, userId, connectionId);
  }

  saveOpenRouterCredential(
    params: SaveOpenRouterCredentialParams,
  ): Promise<AiRuntimeConnection> {
    return saveOpenRouterCredential(this.database, params);
  }

  setConnectionValidation(
    params: SetConnectionValidationParams,
  ): Promise<AiRuntimeConnection> {
    return setConnectionValidation(this.db, params);
  }

  createSession(
    params: SessionRequestParams,
  ): Promise<AiExecutionSessionBinding> {
    return createSession(this.db, params);
  }

  resolveConversationRestart(
    params: ResolveConversationRestartParams,
  ): Promise<ConversationRestartTarget> {
    return resolveConversationRestart(this.db, params);
  }

  restartConversation(params: RestartConversationParams): Promise<{
    session: AiExecutionSessionBinding;
    execution: AiExecution;
    created: boolean;
  }> {
    return restartConversation(this.db, params);
  }

  getExecutionIfExists(
    userId: string,
    executionId: string,
    capabilities: AiRuntimeCapabilitySnapshot,
  ): Promise<AiExecution | undefined> {
    return getExecutionIfExists(this.db, userId, executionId, capabilities);
  }

  resolveSession(
    params: SessionRequestParams,
  ): Promise<AiExecutionSessionBinding> {
    return resolveSession(this.db, params);
  }

  getThreadSessionConnectionId(
    userId: string,
    memexThreadId: string,
  ): Promise<string | undefined> {
    return getThreadSessionConnectionId(this.db, userId, memexThreadId);
  }

  /**
   * The chat's saved user and assistant turns as text, oldest first, up to
   * but not including `beforeMessageId` when given.
   */
  async listConversationTurns(params: {
    userId: string;
    memexThreadId: string;
    beforeMessageId?: string;
  }): Promise<AiExecutionConversationTurn[]> {
    const turns: AiExecutionConversationTurn[] = [];
    let offset = 0;
    while (true) {
      const { data, error } = await this.db
        .from("chat_thread_messages")
        .select("id, role, content, visibility")
        .eq("thread_id", params.memexThreadId)
        .eq("user_id", params.userId)
        .in("role", ["user", "assistant"])
        .eq("is_draft", false)
        .order("created_at", { ascending: true })
        .order("sequence", { ascending: true })
        .range(offset, offset + HISTORY_PAGE_SIZE - 1);
      const rows = requiredData(data, error);
      for (const row of rows) {
        if (params.beforeMessageId && row.id === params.beforeMessageId) {
          return turns;
        }
        if ((row.visibility ?? "conversation") !== "conversation") continue;
        const text = getConversationTurnText(row.content);
        if (text) turns.push({ role: row.role as "user" | "assistant", text });
      }
      if (rows.length === 0) break;
      offset += rows.length;
    }
    if (params.beforeMessageId) {
      throw new Error("Conversation restart target is not a saved message");
    }
    return turns;
  }

  getSession(
    userId: string,
    sessionId: string,
    capabilities: AiRuntimeCapabilitySnapshot,
  ): Promise<AiExecutionSessionBinding> {
    return getSession(this.db, userId, sessionId, capabilities);
  }

  getRecentConnectionCheckpoints(params: RecentCheckpointsParams): Promise<
    Array<{
      sessionId: string;
      checkpoint: {
        objectPath: string;
        generation: number;
        checksum?: string;
      };
    }>
  > {
    return getRecentConnectionCheckpoints(this.db, params);
  }

  createExecution(params: CreateExecutionParams): Promise<AiExecution> {
    return createExecution(this.db, params);
  }

  getExecution(
    userId: string,
    executionId: string,
    options: { includeLastEventSequence?: boolean } = {},
  ): Promise<AiExecution> {
    return getExecution(this.db, userId, executionId, options);
  }

  updateExecution(params: UpdateExecutionParams): Promise<void> {
    return updateExecution(this.db, params);
  }

  startExecutionAttempt(
    params: StartExecutionAttemptParams,
  ): Promise<AiRuntimeEncryptedConnectionCredential> {
    return startExecutionAttempt(this.db, params);
  }

  commitCheckpoint(params: CommitCheckpointParams): Promise<void> {
    return commitCheckpoint(this.db, params);
  }

  releaseSessionLease(params: SessionLeaseParams): Promise<void> {
    return releaseSessionLease(this.db, params);
  }

  getTaskPreference(
    params: TaskPreferenceKey,
  ): Promise<AiRuntimeTaskPreference | null> {
    return getTaskPreference(this.db, params);
  }

  putTaskPreference(params: PutTaskPreferenceParams): Promise<{
    taskKind: AiExecutionRequest["taskKind"];
    connectionId: string | null;
    modelId: string | null;
    betaEnabled: boolean;
    updatedAt: string;
  }> {
    return putTaskPreference(this.db, params);
  }

  deleteTaskPreference(params: TaskPreferenceKey): Promise<void> {
    return deleteTaskPreference(this.db, params);
  }

  listEvents(
    userId: string,
    executionId: string,
    after: number,
  ): Promise<AiExecutionEvent[]> {
    return listEvents(this.db, userId, executionId, after);
  }

  hasTerminalEventThrough(params: TerminalEventParams): Promise<boolean> {
    return hasTerminalEventThrough(this.db, params);
  }

  appendEvent(params: AppendEventParams): Promise<AiExecutionEvent> {
    return appendEvent(this.db, params);
  }

  createApproval(params: CreateApprovalParams): Promise<void> {
    return createApproval(this.db, params);
  }

  decideApproval(params: DecideApprovalParams): Promise<void> {
    return decideApproval(this.db, params);
  }

  createArtifact(params: CreateArtifactParams): Promise<void> {
    return createArtifact(this.db, params);
  }

  issueMcpToken(params: IssueMcpTokenParams): Promise<string> {
    return issueMcpToken(this.db, params);
  }

  revokeMcpTokens(executionId: string): Promise<void> {
    return revokeMcpTokens(this.db, executionId);
  }

  async persistChatExecution(params: {
    execution: AiExecution;
    session: AiExecutionSessionBinding;
    assistantText: string;
    /** Reasoning the provider exposed while answering, stored with the answer. */
    reasoningText?: string;
    result?: AiExecutionResult;
    committedStateGeneration: number;
    nativeSessionId?: string;
    persistencePhase: "initial" | "final";
    sourceEffects?: AiExecutionStateChanges;
  }): Promise<void> {
    const threadId = params.session.memexThreadId;
    const persistenceOwner =
      params.execution.request.metadata?.persistenceOwner;
    if (
      (params.execution.taskKind !== "chat" &&
        params.execution.taskKind !== "voice_rewrite") ||
      !threadId ||
      persistenceOwner === "agent_runner"
    ) {
      return;
    }
    const { data: currentSession, error: sessionError } = await this.db
      .from("ai_runtime_sessions")
      .select("id")
      .eq("id", params.session.id)
      .eq("user_id", params.execution.userId)
      .eq("memex_thread_id", threadId)
      .neq("status", "closed")
      .maybeSingle();
    if (sessionError) throw new Error(sessionError.message);
    if (!currentSession) return;

    // Answers must be restorable while reference indexing is still pending.
    if (params.persistencePhase === "final") {
      if (
        !(await this.persistChatExecutionMessages({
          ...params,
          threadId,
        }))
      ) {
        return;
      }
    }

    if (params.persistencePhase === "final") {
      await this.finalizeProviderChatRelationships({
        userId: params.execution.userId,
        threadId,
        candidateRootIds: [
          ...(params.sourceEffects?.contentEntityIds ?? []),
          ...params.execution.request.sourcePackets.flatMap((source) => {
            const rootId = source.metadata?.rootContentEntityId;
            return typeof rootId === "string" ? [rootId] : [];
          }),
          ...(params.result?.citations ?? []).flatMap((citation) => {
            const rootId = citation.metadata?.rootContentEntityId;
            return typeof rootId === "string" ? [rootId] : [];
          }),
        ],
      });
    }
    const { data: existing, error: readError } = await this.db
      .from("content_entities")
      .select("metadata, created_at")
      .eq("id", threadId)
      .eq("user_id", params.execution.userId)
      .eq("type", "chatThread")
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (params.persistencePhase === "final" && !existing) {
      throw new Error(
        "Provider chat thread is not owned by the execution user",
      );
    }
    const metadata = getRecord(existing?.metadata);
    const agentState = getRecord(metadata.agent_state);
    const revision = Number(agentState.revision ?? 0);
    const createdAt = timestamp(existing?.created_at);
    const nextMetadata = {
      ...metadata,
      title:
        typeof metadata.title === "string"
          ? metadata.title
          : typeof params.execution.request.metadata?.title === "string"
            ? params.execution.request.metadata.title
            : (getChatThreadTitleFromInput(params.execution.request.input) ??
              "AI chat"),
      agent_state: {
        ...agentState,
        provider_runtime: {
          provider: params.execution.provider,
          connection_id: params.execution.connectionId,
          session_binding_id: params.session.id,
          native_session_id: params.nativeSessionId,
          state_generation: params.committedStateGeneration,
          conversation_revision: params.session.conversationRevision ?? 0,
          runtime_version: params.session.runtimeVersion,
          adapter_version: params.session.adapterVersion,
        },
      },
    };
    const idempotencyKey = `provider-runtime:${params.execution.id}:${params.persistencePhase}`;
    const { data: statePersisted, error: stateError } = await this.db.rpc(
      "persist_ai_runtime_chat_state",
      {
        p_session_id: params.session.id,
        p_execution_id: params.execution.id,
        p_thread_id: threadId,
        p_metadata: nextMetadata,
        p_expected_revision: revision,
        p_created_at: createdAt,
        p_idempotency_key: idempotencyKey,
        p_user_id: params.execution.userId,
        p_execution_state: null,
        p_delete_execution: false,
      },
    );
    if (stateError) throw new Error(stateError.message);
    if (!statePersisted) return;

    if (params.persistencePhase === "initial") {
      await this.persistChatExecutionMessages({ ...params, threadId });
    }
  }

  private async persistChatExecutionMessages(params: {
    execution: AiExecution;
    session: AiExecutionSessionBinding;
    threadId: string;
    assistantText: string;
    reasoningText?: string;
    result?: AiExecutionResult;
  }): Promise<boolean> {
    const { threadId } = params;
    const inputText =
      params.execution.request.input.type === "text"
        ? params.execution.request.input.text
        : JSON.stringify(params.execution.request.input.value);
    const storedExecutionEvents = await this.listEvents(
      params.execution.userId,
      params.execution.id,
      0,
    );
    const lastStoredEvent = storedExecutionEvents.at(-1);
    const hasStoredCompletion = storedExecutionEvents.some(
      (event) => event.type === "completed",
    );
    const terminalEvents: AiExecutionEvent[] =
      params.result && !hasStoredCompletion
        ? [
            {
              version: 1,
              id: `provider-completed:${params.execution.id}`,
              executionId: params.execution.id,
              sequence: (lastStoredEvent?.sequence ?? 0) + 1,
              occurredAt: new Date().toISOString(),
              provider: params.execution.provider,
              type: "completed",
              result: params.result,
            },
          ]
        : [];
    const eventMessages = [...storedExecutionEvents, ...terminalEvents]
      .map((event) => toAgentRunEvent(params.execution, event))
      .filter((event): event is AgentRunEvent => event != null)
      .map((event) => createAgentRunEventMessage(event, threadId));
    const initialReferenceIds = [
      ...new Set(
        params.execution.request.sourcePackets
          .map((source) => source.metadata?.rootContentEntityId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const citedReferenceIds = [
      ...new Set(
        (params.result?.citations ?? []).flatMap((citation) => {
          const rootId = citation.metadata?.rootContentEntityId;
          return typeof rootId === "string" ? [rootId] : [];
        }),
      ),
    ];
    const citationRootByContentId = new Map<string, string>();
    for (const citation of params.result?.citations ?? []) {
      const citationId = citation.metadata?.contentEntityId;
      const rootId = citation.metadata?.rootContentEntityId;
      if (typeof citationId === "string" && typeof rootId === "string") {
        citationRootByContentId.set(citationId, rootId);
      }
    }
    const assistantEditorContent = params.assistantText.trim()
      ? (JSON.parse(
          JSON.stringify({
            type: "doc",
            content: convertMarkdownToEditorContent(params.assistantText, {
              referenceNodeFormat: "storage",
            }).map((node) =>
              applyCitationRootFallbacks(node, citationRootByContentId),
            ),
          }),
        ) as ChatMessageJsonValue)
      : undefined;
    const message = (
      role: "user" | "assistant",
      text: string,
      createdAtOffset: number,
      referenceContentEntityIds: string[],
      editorContent?: ChatMessageJsonValue,
      reasoningText?: string,
    ) => ({
      id: `${params.execution.id}:${role}`,
      role,
      type: "text",
      createdAt: new Date(
        Date.parse(params.execution.createdAt) + createdAtOffset,
      ).toISOString(),
      threadId,
      resourceId: params.execution.userId,
      content: {
        format: 2,
        parts: [
          ...(reasoningText?.trim()
            ? [{ type: "reasoning", text: reasoningText }]
            : []),
          { type: "text", text },
        ],
        metadata: {
          memex: {
            llm_message: { role, content: text },
            agent_run_id: params.execution.id,
            visibility: "conversation",
            reference_content_entity_ids: referenceContentEntityIds,
            ...(editorContent ? { editor_content: editorContent } : {}),
          },
        },
      },
    });
    const { data: messagesPersisted, error: messagesError } = await this.db.rpc(
      "persist_ai_runtime_chat_messages",
      {
        p_session_id: params.session.id,
        p_execution_id: params.execution.id,
        p_thread_id: threadId,
        p_messages: [
          message("user", inputText, 0, initialReferenceIds),
          ...eventMessages,
          ...(params.assistantText.trim()
            ? [
                message(
                  "assistant",
                  params.assistantText,
                  1,
                  citedReferenceIds,
                  assistantEditorContent,
                  params.reasoningText,
                ),
              ]
            : []),
        ],
        p_user_id: params.execution.userId,
      },
    );
    if (messagesError) throw new Error(messagesError.message);
    return messagesPersisted === true;
  }

  private async finalizeProviderChatRelationships(params: {
    userId: string;
    threadId: string;
    candidateRootIds: string[];
  }): Promise<void> {
    const { data: thread, error: threadError } = await this.db
      .from("content_entities")
      .select("id")
      .eq("id", params.threadId)
      .eq("user_id", params.userId)
      .eq("type", "chatThread")
      .maybeSingle();
    if (threadError) throw new Error(threadError.message);
    if (!thread) {
      throw new Error(
        "Provider chat thread is not owned by the execution user",
      );
    }
    const rootIds = await this.getAuthorizedProviderChatRootIds(params);
    // Page history uses these links and must not wait for search indexing.
    if (rootIds.length > 0) {
      const { error } = await this.db
        .from("content_entities_relationships")
        .upsert(
          rootIds.map((rootId) => ({
            source_id: params.threadId,
            target_id: rootId,
            relationship_type: "reference" as const,
          })),
          { onConflict: "source_id,target_id,relationship_type" },
        );
      if (error) throw new Error(error.message);
    }
    // A passage the user asked about stays the chat's reference: link the
    // user's own selectors among the run's content.
    const selectorIds = await this.getOwnedProviderChatSelectorIds({
      userId: params.userId,
      candidateIds: params.candidateRootIds,
    });
    if (selectorIds.length > 0) {
      const { error } = await this.db
        .from("content_entities_relationships")
        .upsert(
          selectorIds.map((selectorId) => ({
            source_id: params.threadId,
            target_id: selectorId,
            relationship_type: "selector" as const,
          })),
          { onConflict: "source_id,target_id,relationship_type" },
        );
      if (error) throw new Error(error.message);
    }
  }

  private async getOwnedProviderChatSelectorIds(params: {
    userId: string;
    candidateIds: string[];
  }): Promise<string[]> {
    const candidateIds = [
      ...new Set(params.candidateIds.map((id) => id.trim())),
    ].filter(Boolean);
    if (candidateIds.length === 0) return [];
    const [selectorsResult, ownedResult] = await Promise.all([
      this.db
        .from("content_entities")
        .select("id")
        .eq("type", "selector")
        .in("id", candidateIds),
      this.db
        .from("user_content_entities")
        .select("content_id")
        .eq("user_id", params.userId)
        .in("content_id", candidateIds),
    ]);
    if (selectorsResult.error) throw new Error(selectorsResult.error.message);
    if (ownedResult.error) throw new Error(ownedResult.error.message);
    const ownedIds = new Set(
      (ownedResult.data ?? []).map((row) => row.content_id),
    );
    return (selectorsResult.data ?? []).flatMap((row) =>
      ownedIds.has(row.id) ? [row.id] : [],
    );
  }

  private async getAuthorizedProviderChatRootIds(params: {
    userId: string;
    threadId: string;
    candidateRootIds: string[];
  }): Promise<string[]> {
    const candidateRootIds = [
      ...new Set(
        params.candidateRootIds
          .map((id) => id.trim())
          .filter((id) => id && id !== params.threadId),
      ),
    ];
    if (candidateRootIds.length === 0) return [];
    const [existingResult, ownedResult, sharesResult] = await Promise.all([
      this.db
        .from("content_entities")
        .select("id, user_id, type")
        .in("id", candidateRootIds),
      this.db
        .from("user_content_entities")
        .select("content_id")
        .eq("user_id", params.userId)
        .in("content_id", candidateRootIds),
      this.db
        .from("shared_resources")
        .select("id, resource_id, owner_user_id, access_mode")
        .eq("resource_type", "library_entry")
        .in("resource_id", candidateRootIds),
    ]);
    if (existingResult.error) throw new Error(existingResult.error.message);
    if (ownedResult.error) throw new Error(ownedResult.error.message);
    if (sharesResult.error) throw new Error(sharesResult.error.message);
    const shares = sharesResult.data ?? [];
    const shareIds = shares.map((share) => share.id);
    const grantsResult = shareIds.length
      ? await this.db
          .from("shared_resource_grants")
          .select("shared_resource_id")
          .eq("grantee_user_id", params.userId)
          .is("revoked_at", null)
          .in("shared_resource_id", shareIds)
      : { data: [], error: null };
    if (grantsResult.error) throw new Error(grantsResult.error.message);
    const eligibleRootRows = (existingResult.data ?? []).filter(
      (row) => row.type !== "selector" && row.type !== "annotation",
    );
    return filterAuthorizedChatRootIds({
      userId: params.userId,
      threadId: params.threadId,
      candidateRootIds,
      existingRootIds: eligibleRootRows.map((row) => row.id),
      ownedRootIds: [
        ...eligibleRootRows.flatMap((row) =>
          row.user_id === params.userId ? [row.id] : [],
        ),
        ...(ownedResult.data ?? []).map((row) => row.content_id),
      ],
      sharedResources: shares.flatMap((share) =>
        share.resource_id
          ? [
              {
                id: share.id,
                resourceId: share.resource_id,
                ownerUserId: share.owner_user_id,
                accessMode: share.access_mode,
              },
            ]
          : [],
      ),
      activeGrantedSharedResourceIds: (grantsResult.data ?? []).map(
        (grant) => grant.shared_resource_id,
      ),
    });
  }
}

function getConversationTurnText(content: unknown): string {
  const record = getRecord(content);
  const llmContent = getRecord(
    getRecord(getRecord(record.metadata).memex).llm_message,
  ).content;
  if (typeof llmContent === "string" && llmContent.trim()) {
    return llmContent.trim();
  }
  const parts = Array.isArray(record.parts) ? record.parts : [];
  return parts
    .map((part) => getRecord(part))
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => String(part.text))
    .join("\n")
    .trim();
}
