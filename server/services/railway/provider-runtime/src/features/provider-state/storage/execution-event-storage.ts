import type { SupabaseClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import type {
  TerminalEventParams,
  AppendEventParams,
  CreateApprovalParams,
  DecideApprovalParams,
  CreateArtifactParams,
} from "../types";
import { requiredData, mapEvent } from "../utils/ai-runtime-rows";

const EVENT_PAGE_SIZE = 500;

/** The signal cancels the database requests. */
export function listEvents(
  db: SupabaseClient,
  userId: string,
  executionId: string,
  after: number,
  signal?: AbortSignal,
): Effect.Effect<ReturnType<typeof mapEvent>[], unknown> {
  return Effect.gen(function* () {
    const events: ReturnType<typeof mapEvent>[] = [];
    let cursor = after;
    while (true) {
      const rows = yield* Effect.tryPromise({
        try: async () => {
          const page = db
            .from("ai_runtime_events")
            .select("*")
            .eq("execution_id", executionId)
            .eq("user_id", userId)
            .gt("sequence", cursor)
            .order("sequence")
            .limit(EVENT_PAGE_SIZE);
          const { data, error } = await (signal
            ? page.abortSignal(signal)
            : page);
          return requiredData(data, error);
        },
        catch: (error) => error,
      });
      for (const row of rows) {
        const event = mapEvent(row);
        events.push(event);
        cursor = event.sequence;
      }
      if (rows.length === 0) return events;
    }
  });
}

export function hasTerminalEventThrough(
  db: SupabaseClient,
  params: TerminalEventParams,
): Effect.Effect<boolean, unknown> {
  const { signal } = params;
  return Effect.tryPromise({
    try: async () => {
      const query = db
        .from("ai_runtime_events")
        .select("sequence")
        .eq("execution_id", params.executionId)
        .eq("user_id", params.userId)
        .lte("sequence", params.sequence)
        .in("event_type", ["completed", "error"])
        .limit(1);
      const { data, error } = await (signal
        ? query.abortSignal(signal)
        : query);
      return requiredData(data, error).length > 0;
    },
    catch: (error) => error,
  });
}

export async function appendEvent(
  db: SupabaseClient,
  params: AppendEventParams,
) {
  const { type, ...payload } = params.payload;
  const { data, error } = await db.rpc("append_ai_runtime_event", {
    p_execution_id: params.execution.id,
    p_user_id: params.execution.userId,
    p_provider: params.execution.provider,
    p_event_type: type,
    p_payload: payload,
    p_provider_event_id: params.providerEventId,
    p_schema_version: 1,
  });
  return mapEvent(requiredData(data, error));
}

export async function createApproval(
  db: SupabaseClient,
  params: CreateApprovalParams,
): Promise<void> {
  const nativeRequestId = params.approval.metadata?.nativeRequestId;
  const { error } = await db.from("ai_runtime_approvals").upsert(
    {
      id: params.approval.id,
      execution_id: params.execution.id,
      user_id: params.execution.userId,
      tool_call_id: params.approval.toolCallId ?? params.approval.id,
      provider_correlation_id:
        typeof nativeRequestId === "string" ? nativeRequestId : undefined,
      session_generation: params.sessionGeneration,
      policy_snapshot: params.execution.request.toolPolicy,
      request: params.approval,
      status: "pending",
      expires_at: params.approval.expiresAt,
    },
    { onConflict: "id" },
  );
  if (error) throw new Error(error.message);
}

export async function decideApproval(
  db: SupabaseClient,
  params: DecideApprovalParams,
): Promise<void> {
  const { error } = await db
    .from("ai_runtime_approvals")
    .update({
      status: params.decision.decision === "approved" ? "approved" : "rejected",
      decision: params.decision,
      decided_at: params.decision.decidedAt,
    })
    .eq("id", params.decision.approvalId)
    .eq("execution_id", params.executionId)
    .eq("user_id", params.userId);
  if (error) throw new Error(error.message);
}

export async function createArtifact(
  db: SupabaseClient,
  params: CreateArtifactParams,
): Promise<void> {
  const { error } = await db.from("ai_runtime_artifacts").upsert({
    id: params.artifact.id,
    execution_id: params.execution.id,
    user_id: params.execution.userId,
    title: params.artifact.title,
    artifact_type: params.artifact.type,
    payload: params.artifact,
    storage_path: params.artifact.storageObjectId,
  });
  if (error) throw new Error(error.message);
}
