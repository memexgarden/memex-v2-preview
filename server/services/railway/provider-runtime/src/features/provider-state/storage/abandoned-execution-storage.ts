import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type {
  AbandonedExecution,
  AbandonedExecutionTarget,
  ConnectionCapabilities,
  RenewSessionLeaseParams,
  SessionRequestParams,
} from "../types";
import {
  type DatabaseRow,
  mapExecution,
  mapSession,
  requiredData,
} from "../utils/ai-runtime-rows";

/** How long a session stays with a process that no longer renews its lease. */
const RENEWED_LEASE_SECONDS = 30;
const RENEWAL_TIMEOUT_MS = 3_000;

/**
 * A live run has no lease only before its start, between two attempts and
 * while it saves a finished answer. These last seconds.
 */
const UNLEASED_RUN_LIMIT_MS = 2 * 60_000;

/** The statuses of a run that keeps new runs out of its session. */
const BLOCKING_STATUSES = [
  "queued",
  "starting",
  "running",
  "waiting_for_input",
  "waiting_for_approval",
];

export function renewSessionLease(
  db: SupabaseClient,
  params: RenewSessionLeaseParams,
): Effect.Effect<void, unknown> {
  return attempt(async (signal) => {
    const { error } = await db
      .rpc("acquire_ai_runtime_session_lease", {
        p_session_id: params.sessionId,
        p_execution_id: params.executionId,
        p_expected_generation: params.expectedGeneration,
        p_lease_token: params.leaseToken,
        p_lease_seconds: RENEWED_LEASE_SECONDS,
      })
      .abortSignal(
        AbortSignal.any([signal, AbortSignal.timeout(RENEWAL_TIMEOUT_MS)]),
      );
    if (error) throw new Error(error.message);
  });
}

/**
 * Takes the session from a run whose process is dead: its lease ended, or it
 * has none for too long. One conditional write decides, so an owner that
 * renews at the same time keeps its session, and only one caller gets it.
 */
export function claimAbandonedExecution(
  db: SupabaseClient,
  target: AbandonedExecutionTarget,
): Effect.Effect<AbandonedExecution | undefined, unknown> {
  return Effect.gen(function* () {
    const session = yield* attempt(async (signal) => {
      const { data, error } = await db
        .from("ai_runtime_sessions")
        .select("*")
        .eq("user_id", target.userId)
        .match(
          "sessionId" in target
            ? { id: target.sessionId }
            : { memex_thread_id: target.memexThreadId },
        )
        .abortSignal(signal)
        .maybeSingle<DatabaseRow>();
      if (error) throw new Error(error.message);
      return data;
    });
    if (!session || (target.stopped && !session.lease_execution_id)) {
      return undefined;
    }
    const row = yield* attempt(async (signal) => {
      const { data, error } = await db
        .from("ai_runtime_executions")
        .select("*, ai_runtime_connections(capabilities)")
        .match({
          session_id: session.id,
          user_id: target.userId,
          ...(target.stopped && { id: session.lease_execution_id }),
        })
        .in("status", target.stopped ? ["cancelled"] : BLOCKING_STATUSES)
        .abortSignal(signal)
        .maybeSingle<DatabaseRow>();
      if (error) throw new Error(error.message);
      return data;
    });
    if (!row) return undefined;

    const unleasedLimit = Date.now() - UNLEASED_RUN_LIMIT_MS;
    if (
      !session.lease_token &&
      Date.parse(String(row.updated_at)) > unleasedLimit
    ) {
      return undefined;
    }
    const leaseToken = randomUUID();
    const claimed = yield* attempt(async () => {
      const claim = db
        .from("ai_runtime_sessions")
        .update({
          lease_token: leaseToken,
          // The database refuses a renewal of a stopped run. Its ID lets another
          // caller repeat an end that did not finish.
          lease_execution_id: target.stopped ? row.id : null,
          lease_expires_at: new Date(
            Date.now() + RENEWED_LEASE_SECONDS * 1_000,
          ).toISOString(),
        })
        .eq("id", session.id)
        .eq("user_id", target.userId);
      const { data, error } = await (
        session.lease_token
          ? claim
              .eq("lease_token", session.lease_token)
              // The clock of the database, which also set this time.
              .lte("lease_expires_at", "now")
          : claim
              .is("lease_token", null)
              .lte("updated_at", new Date(unleasedLimit).toISOString())
      ).select("id");
      return requiredData(data, error);
    });
    if (!claimed.length) return undefined;

    const connection = row.ai_runtime_connections as DatabaseRow | undefined;
    const capabilities = (connection?.capabilities ??
      {}) as ConnectionCapabilities;
    return {
      execution: mapExecution(row, capabilities),
      session: mapSession(session, {
        capabilities,
      } as SessionRequestParams["connection"]),
      leaseToken,
    };
  });
}
