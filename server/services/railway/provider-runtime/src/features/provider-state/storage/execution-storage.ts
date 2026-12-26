import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import {
  ExecutionNotFoundError,
  ExecutionStatusChangedError,
  SessionBusyError,
} from "../../core/utils/execution-state-errors";
import type {
  AiRuntimeEncryptedConnectionCredential,
  ConnectionCapabilities,
  CreateExecutionParams,
  UpdateExecutionParams,
  StartExecutionAttemptParams,
  IssueMcpTokenParams,
} from "../types";
import {
  type DatabaseRow,
  requiredData,
  mapEncryptedConnectionCredential,
  mapExecution,
} from "../utils/ai-runtime-rows";

/** PostgREST gives this code when a single row was asked for and none exists. */
const NO_ROWS_CODE = "PGRST116";
const ONE_ACTIVE_RUN_INDEX = "ai_runtime_executions_one_active_session_idx";
const LEASE_REFUSED = "Session lease unavailable";
/** The statuses in which the database gives a run the lease of its session. */
const LEASABLE_STATUSES = [
  "queued",
  "starting",
  "running",
  "waiting_for_input",
  "waiting_for_approval",
];

export function getExecutionIfExists(
  db: SupabaseClient,
  userId: string,
  executionId: string,
  capabilities: ConnectionCapabilities,
) {
  return attempt(async (signal) => {
    const { data, error } = await db
      .from("ai_runtime_executions")
      .select("*")
      .eq("id", executionId)
      .eq("user_id", userId)
      .abortSignal(signal)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? mapExecution(data, capabilities) : undefined;
  });
}

export function createExecution(
  db: SupabaseClient,
  params: CreateExecutionParams,
) {
  return attempt(async () => {
    const now = new Date().toISOString();
    const { data, error } = await db
      .from("ai_runtime_executions")
      .insert({
        id: params.request.executionId,
        user_id: params.request.userId,
        connection_id: params.connection.id,
        session_id: params.session.id,
        task_kind: params.request.taskKind,
        status: "queued",
        expected_state_generation:
          params.request.expectedStateGeneration ??
          params.session.stateGeneration,
        // Audit/input snapshot only. Durable thread source context must
        // come from content relationships, never this request payload.
        input: params.request,
        policy_snapshot: {
          toolPolicy: params.request.toolPolicy,
          mcpPolicy: params.request.mcpPolicy,
        },
        runtime_version: params.connection.capabilities.runtimeVersion,
        adapter_version: params.connection.capabilities.adapterVersion,
      })
      .select("*")
      .single();
    if (error?.message.includes(ONE_ACTIVE_RUN_INDEX)) {
      throw new SessionBusyError();
    }
    const execution = mapExecution(
      requiredData(data, error),
      params.connection.capabilities,
    );
    return { ...execution, createdAt: execution.createdAt || now };
  });
}

export function getExecution(
  db: SupabaseClient,
  userId: string,
  executionId: string,
  options: { includeLastEventSequence?: boolean } = {},
): Effect.Effect<ReturnType<typeof mapExecution>, unknown> {
  return Effect.gen(function* () {
    const execution = yield* attempt(async (signal) => {
      const { data, error } = await db
        .from("ai_runtime_executions")
        .select("*, ai_runtime_connections(capabilities)")
        .eq("id", executionId)
        .eq("user_id", userId)
        .abortSignal(signal)
        .single();
      if (error?.code === NO_ROWS_CODE) {
        throw new ExecutionNotFoundError(error.message);
      }
      const row = requiredData(data, error);
      const connection = row.ai_runtime_connections as DatabaseRow | undefined;
      return mapExecution(
        row,
        (connection?.capabilities ?? {}) as ConnectionCapabilities,
      );
    });
    if (options.includeLastEventSequence === false) return execution;
    const lastEventSequence = yield* attempt(async (signal) => {
      const { data, error } = await db
        .from("ai_runtime_events")
        .select("sequence")
        .eq("execution_id", executionId)
        .eq("user_id", userId)
        .order("sequence", { ascending: false })
        .limit(1)
        .abortSignal(signal)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return Number(data?.sequence ?? 0);
    });
    return { ...execution, lastEventSequence };
  });
}

export function updateExecution(
  db: SupabaseClient,
  params: UpdateExecutionParams,
): Effect.Effect<void, unknown> {
  return attempt(async () => {
    const terminal = [
      "completed",
      "failed",
      "cancelled",
      "interrupted",
      "outcome_unknown",
    ].includes(params.status);
    const update = db
      .from("ai_runtime_executions")
      .update({
        status: params.status,
        error: params.error,
        result: params.result,
        started_at:
          params.status === "running" ? new Date().toISOString() : undefined,
        completed_at: terminal ? new Date().toISOString() : undefined,
      })
      .eq("id", params.executionId)
      .eq("user_id", params.userId)
      .neq("status", "interrupted");
    if (params.expectedStatuses) {
      const { data, error } = await update
        .in("status", params.expectedStatuses)
        .select("id")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new ExecutionStatusChangedError();
      return;
    }
    // A Stop that another replica saved stays until this run reads it.
    const { error } = await (terminal
      ? update
      : update.neq("status", "cancelled"));
    if (error) throw new Error(error.message);
  });
}

export function listCancelledExecutions(
  db: SupabaseClient,
  executionIds: string[],
): Effect.Effect<string[], unknown> {
  return Effect.gen(function* () {
    const cancelled: string[] = [];
    const timeout = AbortSignal.timeout(3_000);
    // Bound each PostgREST URL even at maximum execution capacity.
    for (let i = 0; i < executionIds.length; i += 100) {
      const rows = yield* attempt(async (signal) => {
        const { data, error } = await db
          .from("ai_runtime_executions")
          .select("id")
          .in("id", executionIds.slice(i, i + 100))
          .eq("status", "cancelled")
          .abortSignal(AbortSignal.any([signal, timeout]));
        return requiredData(data, error);
      });
      cancelled.push(...rows.map(({ id }) => id));
    }
    return cancelled;
  });
}

export function startExecutionAttempt(
  db: SupabaseClient,
  params: StartExecutionAttemptParams,
): Effect.Effect<AiRuntimeEncryptedConnectionCredential, unknown> {
  return Effect.gen(function* () {
    const { data, error } = yield* attempt(() =>
      db
        .rpc("start_ai_runtime_execution_attempt", {
          p_user_id: params.userId,
          p_connection_id: params.connectionId,
          p_session_id: params.sessionId,
          p_execution_id: params.executionId,
          p_expected_generation: params.expectedGeneration,
          p_lease_token: params.leaseToken,
        })
        .single<DatabaseRow>(),
    );
    if (
      error?.message.includes(LEASE_REFUSED) &&
      (yield* canStartLater(db, params))
    ) {
      return yield* Effect.fail(new SessionBusyError());
    }
    return yield* attempt(() =>
      mapEncryptedConnectionCredential(requiredData(data, error)),
    );
  });
}

/**
 * The database refuses a lease with one text for every reason. When the run and
 * its session are still valid, only another run can have held the session. That
 * run can give it back before this read, so the lease itself proves nothing.
 */
function canStartLater(
  db: SupabaseClient,
  params: StartExecutionAttemptParams,
): Effect.Effect<boolean, unknown> {
  return attempt(async (signal) => {
    const { data, error } = await db
      .from("ai_runtime_executions")
      .select(
        "id, ai_runtime_sessions!ai_runtime_executions_session_id_fkey!inner(id)",
      )
      .eq("id", params.executionId)
      .eq("user_id", params.userId)
      .in("status", LEASABLE_STATUSES)
      .eq("ai_runtime_sessions.id", params.sessionId)
      .eq("ai_runtime_sessions.state_generation", params.expectedGeneration)
      .neq("ai_runtime_sessions.status", "closed")
      .abortSignal(signal)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data !== null;
  });
}

export function issueMcpToken(
  db: SupabaseClient,
  params: IssueMcpTokenParams,
): Effect.Effect<string, unknown> {
  return attempt(async () => {
    const token = `memex_run_${randomBytes(32).toString("base64url")}`;
    const tokenHash = createHash("sha256").update(token).digest("base64url");
    const { error } = await db.from("ai_runtime_mcp_tokens").insert({
      token_hash: tokenHash,
      execution_id: params.execution.id,
      user_id: params.execution.userId,
      scopes: params.scopes,
      expires_at: new Date(
        Date.now() + (params.ttlMs ?? 60 * 60_000),
      ).toISOString(),
    });
    if (error) throw new Error(error.message);
    return token;
  });
}

export function revokeMcpTokens(
  db: SupabaseClient,
  executionId: string,
): Effect.Effect<void, unknown> {
  return attempt(async () => {
    const { error } = await db
      .from("ai_runtime_mcp_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("execution_id", executionId)
      .is("revoked_at", null);
    if (error) throw new Error(error.message);
  });
}
