import type { SupabaseClient } from "@supabase/supabase-js";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { getChatThreadTitleFromInput } from "../utils/ai-runtime-helpers";
import {
  buildChatExecutionMessages,
  getConversationTurnText,
} from "../utils/chat-execution-messages";
import type {
  ConversationTurn,
  ConversationTurnsParams,
  PersistChatExecutionParams,
  ChatExecutionMessagesParams,
} from "../types";
import { requiredData, timestamp, getRecord } from "../utils/ai-runtime-rows";
import { listEvents } from "./execution-event-storage";
import { finalizeProviderChatRelationships } from "./chat-reference-storage";

const HISTORY_PAGE_SIZE = 500;

/**
 * The chat's saved user and assistant turns as text, oldest first, up to
 * but not including `beforeMessageId` when given.
 */
export async function listConversationTurns(
  db: SupabaseClient,
  params: ConversationTurnsParams,
) {
  const turns: ConversationTurn[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await db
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

export async function persistChatExecution(
  db: SupabaseClient,
  params: PersistChatExecutionParams,
): Promise<void> {
  const threadId = params.session.memexThreadId;
  const persistenceOwner = params.execution.request.metadata?.persistenceOwner;
  if (
    (params.execution.taskKind !== "chat" &&
      params.execution.taskKind !== "voice_rewrite") ||
    !threadId ||
    persistenceOwner === "agent_runner"
  ) {
    return;
  }
  const { data: currentSession, error: sessionError } = await db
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
      !(await persistChatExecutionMessages(db, {
        ...params,
        threadId,
      }))
    ) {
      return;
    }
  }

  if (params.persistencePhase === "final") {
    await finalizeProviderChatRelationships(db, {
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
  const { data: existing, error: readError } = await db
    .from("content_entities")
    .select("metadata, created_at")
    .eq("id", threadId)
    .eq("user_id", params.execution.userId)
    .eq("type", "chatThread")
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (params.persistencePhase === "final" && !existing) {
    throw new Error("Provider chat thread is not owned by the execution user");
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
  const { data: statePersisted, error: stateError } = await db.rpc(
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
    await persistChatExecutionMessages(db, { ...params, threadId });
  }
}

async function persistChatExecutionMessages(
  db: SupabaseClient,
  params: ChatExecutionMessagesParams,
): Promise<boolean> {
  const { threadId } = params;
  const storedExecutionEvents = await runRuntimeEffect(
    listEvents(db, params.execution.userId, params.execution.id, 0),
  );
  const { data: messagesPersisted, error: messagesError } = await db.rpc(
    "persist_ai_runtime_chat_messages",
    {
      p_session_id: params.session.id,
      p_execution_id: params.execution.id,
      p_thread_id: threadId,
      p_messages: buildChatExecutionMessages({
        ...params,
        storedExecutionEvents,
      }),
      p_user_id: params.execution.userId,
    },
  );
  if (messagesError) throw new Error(messagesError.message);
  return messagesPersisted === true;
}
