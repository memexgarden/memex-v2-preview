import type { SupabaseClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type {
  TerminalEventParams,
  AppendEventParams,
  CreateApprovalParams,
  DecideApprovalParams,
  CreateArtifactParams,
} from "../types";
import { requiredData, mapEvent } from "../utils/ai-runtime-rows";

const EVENT_PAGE_SIZE = 500;

export function listEvents(
  db: SupabaseClient,
  userId: string,
  executionId: string,
  after: number,
): Effect.Effect<ReturnType<typeof mapEvent>[], unknown> {
  return Effect.gen(function* () {
    const events: ReturnType<typeof mapEvent>[] = [];
    let cursor = after;
    while (true) {
      const rows = yield* attempt(async (signal) => {
        const { data, error } = await db
          .from("ai_runtime_events")
          .select("*")
          .eq("execution_id", executionId)
          .eq("user_id", userId)
          .gt("sequence", cursor)
          .order("sequence")
          .limit(EVENT_PAGE_SIZE)
          .abortSignal(signal);
        return requiredData(data, error);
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
  return attempt(async (signal) => {
    const { data, error } = await db
      .from("ai_runtime_events")
      .select("sequence")
      .eq("execution_id", params.executionId)
      .eq("user_id", params.userId)
      .lte("sequence", params.sequence)
      .in("event_type", ["completed", "error"])
      .limit(1)
      .abortSignal(signal);
    return requiredData(data, error).length > 0;
  });
}

export function appendEvent(db: SupabaseClient, params: AppendEventParams) {
  return attempt(async () => {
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
  });
}

export function createApproval(
  db: SupabaseClient,
  params: CreateApprovalParams,
): Effect.Effect<void, unknown> {
  return attempt(async () => {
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
  });
}

export function decideApproval(
  db: SupabaseClient,
  params: DecideApprovalParams,
): Effect.Effect<void, unknown> {
  const status =
    params.decision.decision === "approved" ? "approved" : "rejected";
  return attempt(async () => {
    const { data, error } = await db
      .from("ai_runtime_approvals")
      .update({
        status,
        decision: params.decision,
        decided_at: params.decision.decidedAt,
      })
      .eq("id", params.decision.approvalId)
      .eq("execution_id", params.executionId)
      .eq("user_id", params.userId)
      // The same decision can come again after a request that failed later.
      .in("status", ["pending", status])
      .select("id");
    if (requiredData(data, error).length === 0) {
      throw new Error("The approval is not open for this decision");
    }
  });
}

export function cancelPendingApprovals(
  db: SupabaseClient,
  userId: string,
  executionId: string,
): Effect.Effect<void, unknown> {
  return attempt(async () => {
    const { error } = await db
      .from("ai_runtime_approvals")
      .update({ status: "cancelled", decided_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("execution_id", executionId)
      .eq("status", "pending");
    if (error) throw new Error(error.message);
  });
}

export function createArtifact(
  db: SupabaseClient,
  params: CreateArtifactParams,
): Effect.Effect<void, unknown> {
  return attempt(async () => {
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
  });
}
