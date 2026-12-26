import type { SupabaseClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import {
  CONNECTION_METADATA,
  mapConnection,
  mapTaskPreference,
  requiredData,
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

export function getTaskSelectionContext(
  db: SupabaseClient,
  params: TaskPreferenceKey,
): Effect.Effect<AiRuntimeTaskSelectionContext, unknown> {
  return attempt(async (signal) => {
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
      .abortSignal(signal)
      .single();
    const row = requiredData(data, error);
    return {
      connections: row.connections.map((connection: DatabaseRow) =>
        mapConnection(connection),
      ),
      legacyConnections: row.legacyConnections.map(
        (connection: DatabaseRow) => ({
          id: String(connection.id),
          provider: connection.provider as CreateConnectionParams["provider"],
        }),
      ),
      preferences: row.preferences.map((preference: DatabaseRow) =>
        mapTaskPreference(preference),
      ),
    };
  });
}

export function getTaskPreference(
  db: SupabaseClient,
  params: TaskPreferenceKey,
): Effect.Effect<AiRuntimeTaskPreference | null, unknown> {
  return attempt(async (signal) => {
    const { data, error } = await db
      .from("ai_runtime_task_preferences")
      .select("*")
      .eq("user_id", params.userId)
      .eq("task_kind", params.taskKind)
      .abortSignal(signal)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    return mapTaskPreference(data);
  });
}

export function putTaskPreference(
  db: SupabaseClient,
  params: PutTaskPreferenceParams,
) {
  return Effect.gen(function* () {
    if (params.connectionId) {
      yield* getConnection(db, params.userId, params.connectionId);
    }
    const existingPreference =
      params.modelId === undefined
        ? yield* getTaskPreference(db, {
            userId: params.userId,
            taskKind: params.taskKind,
          })
        : null;
    return yield* attempt(async () => {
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
      return mapTaskPreference(requiredData(data, error));
    });
  });
}
