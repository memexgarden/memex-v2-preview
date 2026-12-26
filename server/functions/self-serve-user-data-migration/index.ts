import type { SupabaseClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { readEffect } from "~/features/core/utils/read-effect.ts";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect.ts";
import { createFunctionHandler, type WrapperDeps } from "../_shared/wrapper.ts";

type MigrationRunStatus =
  "queued" | "running" | "finalizing" | "completed" | "failed";

type MigrationRunRow = {
  id: string;
  legacy_firebase_uid: string;
  destination_user_id: string;
  status: MigrationRunStatus;
  stage: string;
  initial_cutoff_at: string;
  final_delta_cutoff_at: string | null;
  queued_at: string;
  started_at: string | null;
  completed_at: string | null;
  failed_at: string | null;
  dismissed_at: string | null;
  failure_code?: string | null;
  failure_metadata?: Record<string, unknown>;
  support_reference: string;
  created_at: string;
  updated_at: string;
};

type MigrationDatabase = {
  public: {
    Tables: {
      user_data_migration_runs: {
        Row: MigrationRunRow;
        Insert: never;
        Update: Partial<MigrationRunRow>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      start_user_data_migration_run: {
        Args: {
          p_destination_user_id: string;
          p_legacy_firebase_uid: string;
        };
        Returns: Array<{ outcome: string; run_id: string | null }>;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

type MigrationInput =
  | { action: "preflight"; firebaseIdToken: string }
  | { action: "start"; firebaseIdToken: string }
  | { action: "status" }
  | { action: "dismiss" };

type SelfServeMigrationStatus = {
  runId: string;
  status: MigrationRunStatus;
  stage: string;
  initialCutoffAt: string;
  finalDeltaCutoffAt: string | null;
  queuedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
  dismissedAt: string | null;
  createdAt: string;
  updatedAt: string;
  supportReference: string;
};

const firebasePublicKeys = createRemoteJWKSet(
  new URL(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
  ),
);

const MEMEX_V1_FIREBASE_PROJECT_ID = "worldbrain-1057";

const ACTIVE_RUN_STATUSES: MigrationRunStatus[] = [
  "queued",
  "running",
  "finalizing",
];

class MigrationWorkerRequestError extends Error {
  readonly name = "MigrationWorkerRequestError";

  constructor(
    message: string,
    readonly transient: boolean,
  ) {
    super(message);
  }
}

function requestMigrationRun(
  runId: string,
): Effect.Effect<void, MigrationWorkerRequestError> {
  return Effect.gen(function* () {
    const origin = process.env.USER_DATA_MIGRATION_WORKER_URL?.trim();
    const token = process.env.MIGRATION_WORKER_TOKEN?.trim();
    if (!origin || !token || !origin.startsWith("https://")) {
      return yield* Effect.fail(
        new MigrationWorkerRequestError(
          "The migration worker is not configured",
          false,
        ),
      );
    }
    const status = yield* Effect.tryPromise({
      try: async () => {
        const response = await fetch(new URL("/admin/run-migration", origin), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-memex-migration-worker-token": token,
          },
          body: JSON.stringify({ runId }),
          redirect: "error",
          signal: AbortSignal.timeout(9_000),
        });
        await response.body?.cancel();
        return response.status;
      },
      catch: () =>
        new MigrationWorkerRequestError(
          "The migration worker is not reachable",
          true,
        ),
    });
    if (status === 202) return;
    return yield* Effect.fail(
      new MigrationWorkerRequestError(
        `The migration worker answered with status ${status}`,
        [502, 503, 504].includes(status),
      ),
    );
  });
}

/**
 * Hands the run to the worker. A run that never reached the worker becomes
 * failed, because nothing looks for queued runs. A run that the worker already
 * began keeps its status.
 */
function startMigrationRun(
  deps: WrapperDeps,
  runId: string,
): Effect.Effect<void, unknown> {
  return requestMigrationRun(runId).pipe(
    // The worker sleeps when idle, so the first request may only wake it.
    Effect.retry({ while: (error) => error.transient, times: 1 }),
    Effect.tapError((error) =>
      Effect.tryPromise({
        try: async () => {
          const { error: updateError } = await getMigrationDb(deps)
            .from("user_data_migration_runs")
            .update({
              status: "failed",
              stage: "failed",
              failed_at: new Date().toISOString(),
              failure_code: "V1_MIGRATION_NOT_STARTED",
              failure_metadata: { support_message: error.message },
            })
            .eq("id", runId)
            .eq("status", "queued");
          if (updateError) throw updateError;
        },
        catch: (cause) => cause,
      }),
    ),
    Effect.mapError(
      (cause) =>
        new Error("Your migration could not be started. Try again.", { cause }),
    ),
  );
}

/** Puts a failed run back, so that the user sees it start again. */
async function requeueFailedRun(
  deps: WrapperDeps,
  runId: string,
): Promise<void> {
  const { error } = await getMigrationDb(deps)
    .from("user_data_migration_runs")
    .update({
      status: "queued",
      stage: "queued",
      failed_at: null,
      failure_code: null,
    })
    .eq("id", runId)
    .eq("status", "failed");
  if (error) throw new Error(`Failed to retry migration: ${error.message}`);
}

function getMigrationDb(deps: WrapperDeps): SupabaseClient<MigrationDatabase> {
  return deps.db as unknown as SupabaseClient<MigrationDatabase>;
}

function requireFirebaseProjectId(): string {
  const projectId = process.env.V1_FIREBASE_PROJECT_ID?.trim();
  if (!projectId) {
    throw new Error("V1 Firebase authentication is not configured");
  }
  if (projectId !== MEMEX_V1_FIREBASE_PROJECT_ID) {
    throw new Error("V1 Firebase authentication is misconfigured");
  }
  return MEMEX_V1_FIREBASE_PROJECT_ID;
}

async function verifyFirebaseIdToken(idToken: string): Promise<string> {
  const normalizedToken = idToken?.trim();
  if (!normalizedToken) {
    throw new Error("A Firebase ID token is required");
  }

  const projectId = requireFirebaseProjectId();
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const { payload } = await jwtVerify(normalizedToken, firebasePublicKeys, {
    audience: projectId,
    issuer: expectedIssuer,
    algorithms: ["RS256"],
  });
  const uid = payload.sub?.trim();

  if (!uid || payload?.iss !== expectedIssuer || payload.aud !== projectId) {
    throw new Error("Invalid Firebase ID token");
  }

  return uid;
}

function toPublicStatus(row: MigrationRunRow): SelfServeMigrationStatus {
  return {
    runId: row.id,
    status: row.status,
    stage: row.stage,
    initialCutoffAt: row.initial_cutoff_at,
    finalDeltaCutoffAt: row.final_delta_cutoff_at,
    queuedAt: row.queued_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    failedAt: row.failed_at,
    dismissedAt: row.dismissed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    supportReference: row.support_reference,
  };
}

const readRunForDestination = Effect.fnUntraced(function* (
  deps: WrapperDeps,
  userId: string,
): Effect.fn.Return<MigrationRunRow | null, unknown> {
  const { data, error } = yield* readEffect((signal) =>
    getMigrationDb(deps)
      .from("user_data_migration_runs")
      .select(
        "id,legacy_firebase_uid,destination_user_id,status,stage,initial_cutoff_at,final_delta_cutoff_at,queued_at,started_at,completed_at,failed_at,dismissed_at,support_reference,created_at,updated_at",
      )
      .eq("destination_user_id", userId)
      .abortSignal(signal)
      .maybeSingle(),
  );
  if (error) {
    return yield* Effect.fail(
      new Error(`Failed to read migration status: ${error.message}`),
    );
  }
  return data;
});

async function selfServeUserDataMigration(
  input: MigrationInput,
  deps: WrapperDeps,
): Promise<
  | Response
  | { preflight: "available" | "already_linked" }
  | { status: SelfServeMigrationStatus | null }
  | {
      status: SelfServeMigrationStatus | null;
      conflict?: "legacy_already_linked" | "destination_already_linked";
    }
> {
  if (
    input?.action !== "preflight" &&
    input?.action !== "start" &&
    input?.action !== "status" &&
    input?.action !== "dismiss"
  ) {
    return Response.json(
      { error: "Unsupported migration action" },
      {
        status: 400,
      },
    );
  }

  if (input.action === "preflight") {
    const legacyUid = await verifyFirebaseIdToken(input.firebaseIdToken);
    const { data, error } = await getMigrationDb(deps)
      .from("user_data_migration_runs")
      .select("id")
      .eq("legacy_firebase_uid", legacyUid)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to preflight migration: ${error.message}`);
    }
    return { preflight: data ? "already_linked" : "available" };
  }

  const userId = deps.userId;
  if (!userId) {
    throw new Error("Authentication required");
  }

  if (input.action === "status") {
    const run = await runBoundaryEffect(readRunForDestination(deps, userId), {
      signal: deps.request.signal,
    });
    return { status: run ? toPublicStatus(run) : null };
  }

  if (input.action === "dismiss") {
    const { data, error } = await getMigrationDb(deps)
      .from("user_data_migration_runs")
      .update({ dismissed_at: new Date().toISOString() })
      .eq("destination_user_id", userId)
      .eq("status", "completed")
      .select(
        "id,legacy_firebase_uid,destination_user_id,status,stage,initial_cutoff_at,final_delta_cutoff_at,queued_at,started_at,completed_at,failed_at,dismissed_at,support_reference,created_at,updated_at",
      )
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to dismiss migration: ${error.message}`);
    }
    if (!data) {
      throw new Error("Only completed migrations can be dismissed");
    }
    return { status: toPublicStatus(data) };
  }

  const legacyUid = await verifyFirebaseIdToken(input.firebaseIdToken);
  const { data, error } = await getMigrationDb(deps).rpc(
    "start_user_data_migration_run",
    {
      p_destination_user_id: userId,
      p_legacy_firebase_uid: legacyUid,
    },
  );
  if (error) {
    throw new Error(`Failed to start migration: ${error.message}`);
  }

  const result = data[0];
  if (!result) {
    throw new Error("Migration start returned no result");
  }
  if (result.outcome === "legacy_conflict") {
    return { status: null, conflict: "legacy_already_linked" };
  }
  if (result.outcome === "destination_conflict") {
    return { status: null, conflict: "destination_already_linked" };
  }
  if (!result.run_id) {
    throw new Error("Migration start did not return a run");
  }

  const run = await runBoundaryEffect(readRunForDestination(deps, userId));
  if (!run || run.id !== result.run_id) {
    throw new Error("Migration run could not be loaded after start");
  }
  if (run.status === "failed") await requeueFailedRun(deps, run.id);
  else if (!ACTIVE_RUN_STATUSES.includes(run.status) || run.stage === "paused")
    return { status: toPublicStatus(run) };
  await runBoundaryEffect(startMigrationRun(deps, run.id));
  const started = await runBoundaryEffect(readRunForDestination(deps, userId));
  return { status: toPublicStatus(started ?? run) };
}

export default createFunctionHandler(
  {
    anonymousAccessAllowed: true,
    passThroughInvalidAuth: false,
    requireServerVerifiedAuth: true,
    oauthExposure: false,
  },
  selfServeUserDataMigration,
);
