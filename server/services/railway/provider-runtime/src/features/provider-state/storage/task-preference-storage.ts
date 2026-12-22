import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CONNECTION_METADATA,
  mapConnection,
  mapTaskPreference,
  requiredData,
  timestamp,
  type DatabaseRow,
} from "../utils/ai-runtime-rows";
import type {
  AiRuntimeTaskPreference,
  AiRuntimeTaskSelectionContext,
  PutTaskPreferenceParams,
  TaskPreferenceKey,
  CreateConnectionParams,
} from "../types";
import { getConnection } from "./connection-storage";

export async function getTaskSelectionContext(
  db: SupabaseClient,
  params: TaskPreferenceKey,
): Promise<AiRuntimeTaskSelectionContext> {
  // Legacy model choices can reference revoked accounts. Their provider
  // metadata is needed for normalization, but their credentials are not.
  const { data, error } = await db
    .from("user_profiles")
    .select(
      `connections:ai_runtime_connections!ai_runtime_connections_user_id_fkey(${CONNECTION_METADATA}), legacyConnections:ai_runtime_connections!ai_runtime_connections_user_id_fkey(id, provider), preferences:ai_runtime_task_preferences!ai_runtime_task_preferences_user_id_fkey(*)`,
    )
    .eq("id", params.userId)
    .neq("connections.status", "revoked")
    .order("updated_at", {
      referencedTable: "connections",
      ascending: false,
    })
    .in(
      "preferences.task_kind",
      params.taskKind === "chat" ? ["chat"] : [params.taskKind, "chat"],
    )
    .single();
  const row = requiredData(data, error);
  return {
    connections: row.connections.map((connection: DatabaseRow) =>
      mapConnection(connection),
    ),
    legacyConnections: row.legacyConnections.map((connection: DatabaseRow) => ({
      id: String(connection.id),
      provider: connection.provider as CreateConnectionParams["provider"],
    })),
    preferences: row.preferences.map((preference: DatabaseRow) =>
      mapTaskPreference(preference),
    ),
  };
}

export async function getTaskPreference(
  db: SupabaseClient,
  params: TaskPreferenceKey,
): Promise<AiRuntimeTaskPreference | null> {
  const { data, error } = await db
    .from("ai_runtime_task_preferences")
    .select("*")
    .eq("user_id", params.userId)
    .eq("task_kind", params.taskKind)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return mapTaskPreference(data);
}

export async function putTaskPreference(
  db: SupabaseClient,
  params: PutTaskPreferenceParams,
) {
  if (params.connectionId) {
    await getConnection(db, params.userId, params.connectionId);
  }
  const existingPreference =
    params.modelId === undefined
      ? await getTaskPreference(db, {
          userId: params.userId,
          taskKind: params.taskKind,
        })
      : null;
  const { data, error } = await db
    .from("ai_runtime_task_preferences")
    .upsert(
      {
        user_id: params.userId,
        task_kind: params.taskKind,
        connection_id: params.connectionId,
        model_id:
          params.modelId !== undefined
            ? params.modelId
            : (existingPreference?.modelId ?? null),
        beta_enabled: params.betaEnabled,
      },
      { onConflict: "user_id,task_kind" },
    )
    .select("*")
    .single();
  const row = requiredData(data, error);
  return {
    taskKind: row.task_kind as AiRuntimeTaskPreference["taskKind"],
    connectionId:
      typeof row.connection_id === "string" ? row.connection_id : null,
    modelId:
      typeof row.model_id === "string" && row.model_id.trim()
        ? row.model_id
        : null,
    betaEnabled: row.beta_enabled === true,
    updatedAt: timestamp(row.updated_at),
  };
}

export async function deleteTaskPreference(
  db: SupabaseClient,
  params: TaskPreferenceKey,
): Promise<void> {
  const { error } = await db
    .from("ai_runtime_task_preferences")
    .delete()
    .eq("user_id", params.userId)
    .eq("task_kind", params.taskKind);
  if (error) throw new Error(error.message);
}
