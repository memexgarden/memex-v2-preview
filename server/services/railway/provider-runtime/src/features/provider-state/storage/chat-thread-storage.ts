import type { SupabaseClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { ChatRevisionConflictError } from "../../core/utils/execution-state-errors";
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
export function listConversationTurns(
  db: SupabaseClient,
  params: ConversationTurnsParams,
) {
  return Effect.gen(function* () {
    const turns: ConversationTurn[] = [];
    let offset = 0;
    while (true) {
      const rows = yield* attempt(async (signal) => {
        const { data, error } = await db
          .from("chat_thread_messages")
          .select("id, role, content, visibility")
          .eq("thread_id", params.memexThreadId)
          .eq("user_id", params.userId)
          .in("role", ["user", "assistant"])
          .eq("is_draft", false)
          .order("created_at", { ascending: true })
          .order("sequence", { ascending: true })
          .range(offset, offset + HISTORY_PAGE_SIZE - 1)
          .abortSignal(signal);
        return requiredData(data, error);
      });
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
      return yield* Effect.fail(
        new Error("Conversation restart target is not a saved message"),
      );
    }
    return turns;
  });
}

/** All steps of the save finish, also when the run stops during it. */
export function persistChatExecution(
  db: SupabaseClient,
  params: PersistChatExecutionParams,
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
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
      const currentSession = yield* attempt(async () => {
        const { data, error } = await db
          .from("ai_runtime_sessions")
          .select("id")
          .eq("id", params.session.id)
          .eq("user_id", params.execution.userId)
          .eq("memex_thread_id", threadId)
          .neq("status", "closed")
          .maybeSingle();
        if (error) throw new Error(error.message);
        return data;
      });
      if (!currentSession) return;

      // Answers must be restorable while reference indexing is still pending.
      if (params.persistencePhase === "final") {
        if (
          !(yield* persistChatExecutionMessages(db, {
            ...params,
            threadId,
          }))
        ) {
          return;
        }
      }

      if (params.persistencePhase === "final") {
        yield* finalizeProviderChatRelationships(db, {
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
      const statePersisted = yield* persistChatState(db, {
        ...params,
        threadId,
      }).pipe(
        Effect.retry({
          times: 5,
          while: (error) => error instanceof ChatRevisionConflictError,
        }),
      );
      if (!statePersisted) return;

      if (params.persistencePhase === "initial") {
        yield* persistChatExecutionMessages(db, { ...params, threadId });
      }
    }),
  );
}

/** Gives false when the state of the chat belongs to a newer run. */
function persistChatState(
  db: SupabaseClient,
  params: PersistChatExecutionParams & { threadId: string },
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const { threadId } = params;
    const existing = yield* attempt(async () => {
      const { data, error } = await db
        .from("content_entities")
        .select("metadata, created_at")
        .eq("id", threadId)
        .eq("user_id", params.execution.userId)
        .eq("type", "chatThread")
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    });
    if (params.persistencePhase === "final" && !existing) {
      return yield* Effect.fail(
        new Error("Provider chat thread is not owned by the execution user"),
      );
    }
    // Read after the revision of the chat: a newer run then either shows here
    // or changes the revision, which the write below requires unchanged.
    const newerExecutions = yield* attempt(async () => {
      const { data, error } = await db
        .from("ai_runtime_executions")
        .select("id")
        .eq("session_id", params.session.id)
        .neq("id", params.execution.id)
        .gt("created_at", params.execution.createdAt)
        .limit(1);
      return requiredData(data, error);
    });
    if (newerExecutions.length > 0) return false;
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
    return yield* attempt(async () => {
      const { data, error } = await db.rpc("persist_ai_runtime_chat_state", {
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
      });
      if (error?.code === "PT409") {
        throw new ChatRevisionConflictError();
      }
      if (error) throw new Error(error.message);
      return data === true;
    });
  });
}

function persistChatExecutionMessages(
  db: SupabaseClient,
  params: ChatExecutionMessagesParams,
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const { threadId } = params;
    const storedExecutionEvents = yield* listEvents(
      db,
      params.execution.userId,
      params.execution.id,
      0,
    );
    return yield* attempt(async () => {
      const { data, error } = await db.rpc("persist_ai_runtime_chat_messages", {
        p_session_id: params.session.id,
        p_execution_id: params.execution.id,
        p_thread_id: threadId,
        p_messages: buildChatExecutionMessages({
          ...params,
          storedExecutionEvents,
        }),
        p_user_id: params.execution.userId,
      });
      if (error) throw new Error(error.message);
      return data === true;
    });
  });
}
