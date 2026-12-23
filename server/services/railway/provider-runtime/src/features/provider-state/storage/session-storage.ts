import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ConversationRestartTarget,
  ConnectionCapabilities,
  SessionRequestParams,
  ResolveConversationRestartParams,
  RestartConversationParams,
  RecentCheckpointsParams,
  CommitCheckpointParams,
  SessionLeaseParams,
} from "../types";
import {
  requiredData,
  getRecord,
  mapSession,
  mapExecution,
} from "../utils/ai-runtime-rows";

export async function createSession(
  db: SupabaseClient,
  params: SessionRequestParams,
) {
  const { data, error } = await db
    .from("ai_runtime_sessions")
    .insert({
      user_id: params.userId,
      connection_id: params.connection.id,
      memex_thread_id:
        typeof params.request.metadata?.memexThreadId === "string"
          ? params.request.metadata.memexThreadId
          : null,
      task_kind: params.request.taskKind,
      status: "ready",
      state_mode: params.connection.capabilities.sessionStateMode,
      state_generation: 0,
      runtime_version: params.connection.capabilities.runtimeVersion,
      adapter_version: params.connection.capabilities.adapterVersion,
      capability_snapshot: params.connection.capabilities,
    })
    .select("*")
    .single();
  return mapSession(requiredData(data, error), params.connection);
}

export async function resolveConversationRestart(
  db: SupabaseClient,
  params: ResolveConversationRestartParams,
): Promise<ConversationRestartTarget> {
  const { data, error } = await db.rpc(
    "resolve_ai_runtime_conversation_restart",
    {
      p_user_id: params.userId,
      p_connection_id: params.connectionId,
      p_memex_thread_id: params.threadId,
      p_restart_message_id: params.messageId,
      p_expected_revision: params.expectedRevision,
    },
  );
  const record = getRecord(requiredData(data, error));
  const checkpoint = getRecord(record.checkpoint);
  return {
    currentSessionId:
      typeof record.currentSessionId === "string"
        ? record.currentSessionId
        : undefined,
    conversationRevision: Number(record.conversationRevision),
    ...(record.checkpoint
      ? {
          checkpoint: {
            executionId: String(checkpoint.executionId),
            nativeSessionId:
              typeof checkpoint.nativeSessionId === "string"
                ? checkpoint.nativeSessionId
                : undefined,
            stateBundleId:
              typeof checkpoint.stateBundleId === "string"
                ? checkpoint.stateBundleId
                : undefined,
            stateBundleChecksum:
              typeof checkpoint.stateBundleChecksum === "string"
                ? checkpoint.stateBundleChecksum
                : undefined,
            stateGeneration: Number(checkpoint.stateGeneration),
            workspaceId: String(checkpoint.workspaceId),
            runtimeVersion: String(checkpoint.runtimeVersion),
            adapterVersion: String(checkpoint.adapterVersion),
            capabilities: checkpoint.capabilities as ConnectionCapabilities,
          },
        }
      : {}),
  };
}

export async function restartConversation(
  db: SupabaseClient,
  params: RestartConversationParams,
) {
  const { data, error } = await db.rpc("restart_ai_runtime_conversation", {
    p_user_id: params.userId,
    p_connection_id: params.connection.id,
    p_request: params.request as never,
    p_expected_session_id: params.currentSessionId,
  });
  const record = getRecord(requiredData(data, error));
  return {
    session: mapSession(getRecord(record.session), params.connection),
    execution: mapExecution(
      getRecord(record.execution),
      params.connection.capabilities,
    ),
    created: record.created === true,
  };
}

export async function resolveSession(
  db: SupabaseClient,
  params: SessionRequestParams,
) {
  if (params.request.metadata?.restartProviderSession === true) {
    if (params.request.sessionBindingId) {
      throw new Error(
        "Provider session restart cannot target an explicit session binding",
      );
    }
    const memexThreadId =
      typeof params.request.metadata.memexThreadId === "string"
        ? params.request.metadata.memexThreadId
        : undefined;
    if (!memexThreadId) {
      throw new Error("Provider session restart requires a Memex thread ID");
    }
    const restartFromExecutionId =
      typeof params.request.metadata.restartFromExecutionId === "string"
        ? params.request.metadata.restartFromExecutionId
        : undefined;
    return restartThreadSession(
      db,
      params,
      memexThreadId,
      restartFromExecutionId,
    );
  }

  if (params.request.sessionBindingId) {
    const session = await getSession(
      db,
      params.userId,
      params.request.sessionBindingId,
      params.connection.capabilities,
    );
    if (session.connectionId !== params.connection.id) {
      throw new Error("Session is pinned to a different connection");
    }
    return session;
  }

  const memexThreadId =
    typeof params.request.metadata?.memexThreadId === "string"
      ? params.request.metadata.memexThreadId
      : undefined;
  if (memexThreadId) {
    const { data, error } = await db
      .from("ai_runtime_sessions")
      .select("*")
      .eq("user_id", params.userId)
      .eq("memex_thread_id", memexThreadId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) {
      // The chat moved to another provider: its session starts
      // anew there and gets the earlier turns as text.
      if (String(data.connection_id) !== params.connection.id) {
        return restartThreadSession(db, params, memexThreadId);
      }
      return mapSession(data, params.connection);
    }
  }
  return createSession(db, params);
}

async function restartThreadSession(
  db: SupabaseClient,
  params: SessionRequestParams,
  memexThreadId: string,
  restartFromExecutionId?: string,
) {
  const { data, error } = await db.rpc("restart_ai_runtime_session", {
    p_user_id: params.userId,
    p_connection_id: params.connection.id,
    p_memex_thread_id: memexThreadId,
    p_task_kind: params.request.taskKind,
    p_state_mode: params.connection.capabilities.sessionStateMode,
    p_runtime_version: params.connection.capabilities.runtimeVersion,
    p_adapter_version: params.connection.capabilities.adapterVersion,
    p_capability_snapshot: params.connection.capabilities,
    p_restart_from_execution_id: restartFromExecutionId ?? null,
  });
  const sessionId = String(requiredData(data, error));
  return getSession(
    db,
    params.userId,
    sessionId,
    params.connection.capabilities,
  );
}

export async function getThreadSessionConnectionId(
  db: SupabaseClient,
  userId: string,
  memexThreadId: string,
): Promise<string | undefined> {
  const { data, error } = await db
    .from("ai_runtime_sessions")
    .select("connection_id")
    .eq("user_id", userId)
    .eq("memex_thread_id", memexThreadId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? String(data.connection_id) : undefined;
}

export async function getSession(
  db: SupabaseClient,
  userId: string,
  sessionId: string,
  capabilities: ConnectionCapabilities,
) {
  const { data, error } = await db
    .from("ai_runtime_sessions")
    .select("*")
    .eq("id", sessionId)
    .eq("user_id", userId)
    .single();
  return mapSession(requiredData(data, error), {
    capabilities,
  } as SessionRequestParams["connection"]);
}

export async function getRecentConnectionCheckpoints(
  db: SupabaseClient,
  params: RecentCheckpointsParams,
): Promise<
  Array<{
    sessionId: string;
    checkpoint: {
      objectPath: string;
      generation: number;
      checksum?: string;
    };
  }>
> {
  const { data, error } = await db
    .from("ai_runtime_sessions")
    .select("id, state_bundle_path, state_bundle_checksum, state_generation")
    .eq("user_id", params.userId)
    .eq("connection_id", params.connectionId)
    .eq("status", "ready")
    .not("state_bundle_path", "is", null)
    .gt("updated_at", params.updatedAfter)
    .order("updated_at", { ascending: false })
    .limit(params.limit ?? 5);
  return requiredData(data, error).flatMap((row) => {
    if (!row.state_bundle_path) return [];
    return [
      {
        sessionId: row.id,
        checkpoint: {
          objectPath: row.state_bundle_path,
          generation: row.state_generation,
          ...(row.state_bundle_checksum
            ? { checksum: row.state_bundle_checksum }
            : {}),
        },
      },
    ];
  });
}

export async function commitCheckpoint(
  db: SupabaseClient,
  params: CommitCheckpointParams,
): Promise<void> {
  const { error } = await db.rpc("commit_ai_runtime_session_checkpoint", {
    p_session_id: params.sessionId,
    p_execution_id: params.executionId,
    p_expected_generation: params.expectedGeneration,
    p_lease_token: params.leaseToken,
    p_provider_session_id: params.nativeSessionId,
    p_state_bundle_path: params.stateBundlePath,
    p_state_bundle_checksum: params.stateBundleChecksum,
    p_last_committed_sequence: params.lastSequence,
    p_status: "ready",
  });
  if (error) throw new Error(error.message);
}

export async function releaseSessionLease(
  db: SupabaseClient,
  params: SessionLeaseParams,
): Promise<void> {
  const { error } = await db
    .from("ai_runtime_sessions")
    .update({
      lease_token: null,
      lease_execution_id: null,
      lease_expires_at: null,
      status: "ready",
    })
    .eq("id", params.sessionId)
    .eq("lease_execution_id", params.executionId)
    .eq("lease_token", params.leaseToken);
  if (error) throw new Error(error.message);
}
