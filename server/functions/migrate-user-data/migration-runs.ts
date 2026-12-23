// Rows built from untyped Firestore documents are cast to the insert type of
// their table at each write; Postgres checks the columns.
import type { TablesInsert } from "@app/common/features/core/database/database.types.ts";
import type { WrapperDeps } from "../_shared/wrapper.ts";
import { DELTA_SINCE_FALLBACK_ISO } from "./migration-constants.ts";
import { readProfileSettings } from "./migration-snapshot.ts";
import { parseIsoTimestamp } from "./time-window.ts";
import type { MigrationState } from "./types.ts";

export async function resolveLegacyFirebaseUid(
  deps: WrapperDeps,
  userId: string,
  inputLegacyFirebaseUid?: string,
): Promise<string | null> {
  const fromInput = inputLegacyFirebaseUid?.trim();
  if (fromInput) {
    return fromInput;
  }
  const { settings } = await readProfileSettings(deps, userId);
  const fromSettings = settings.legacyFirebaseUid;
  if (typeof fromSettings === "string" && fromSettings.trim()) {
    return fromSettings.trim();
  }
  return null;
}

export async function resolveDeltaSince(
  deps: WrapperDeps,
  userId: string,
  inputSince?: string,
): Promise<string> {
  const fromInput = inputSince?.trim();
  if (fromInput) {
    return parseIsoTimestamp(fromInput, "since");
  }

  const { data, error } = await deps.db
    .from("user_data_migration_state")
    .select("full_cutoff_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    throw new Error(
      `Failed to resolve delta since from user_data_migration_state: ${error.message}`,
    );
  }

  const fromState = data?.full_cutoff_at;
  if (!fromState) {
    console.warn(
      `[migrate-user-data] missing user_data_migration_state.full_cutoff_at for user ${userId}; defaulting delta since=${DELTA_SINCE_FALLBACK_ISO}`,
    );
    return DELTA_SINCE_FALLBACK_ISO;
  }
  return parseIsoTimestamp(String(fromState), "since");
}

export async function persistMigrationRunStarted(
  deps: WrapperDeps,
  input: {
    userId: string;
    legacyFirebaseUid: string;
    mode: "full" | "delta";
    startedAt: string;
    cutoffAt: string;
    since?: string;
  },
): Promise<void> {
  const payload: Record<string, unknown> = {
    user_id: input.userId,
    legacy_firebase_uid: input.legacyFirebaseUid,
    updated_at: input.startedAt,
    last_error: null,
  };

  if (input.mode === "full") {
    Object.assign(payload, {
      full_cutoff_at: input.cutoffAt,
      full_status: "running",
      full_started_at: input.startedAt,
      full_completed_at: null,
      // A fresh full migration should not implicitly mark delta as completed.
      // Leave delta in a pending state so it can be triggered explicitly later.
      delta_status: "pending",
      delta_started_at: null,
      delta_completed_at: null,
    });
  } else {
    Object.assign(payload, {
      // Keep canonical anchor stable during a delta run; it advances on completion.
      full_cutoff_at: input.since ?? DELTA_SINCE_FALLBACK_ISO,
      delta_status: "running",
      delta_started_at: input.startedAt,
      delta_completed_at: null,
    });
  }

  const { error } = await deps.db
    .from("user_data_migration_state")
    .upsert(payload as TablesInsert<"user_data_migration_state">, {
      onConflict: "user_id",
    });

  if (error) {
    throw new Error(
      `Failed to persist migration start state in user_data_migration_state: ${error.message}`,
    );
  }
}

export async function persistMigrationRunCompleted(
  deps: WrapperDeps,
  input: {
    userId: string;
    legacyFirebaseUid: string;
    mode: MigrationState["mode"];
    completedAt: string;
    cutoffAt?: string;
  },
): Promise<void> {
  if (!input.cutoffAt) {
    console.warn(
      `[migrate-user-data] completed ${input.mode} run without cutoffAt for user ${input.userId}; canonical since anchor not advanced.`,
    );
    return;
  }

  const payload: Record<string, unknown> = {
    user_id: input.userId,
    legacy_firebase_uid: input.legacyFirebaseUid,
    full_cutoff_at: input.cutoffAt,
    updated_at: input.completedAt,
    last_error: null,
  };

  if (input.mode === "full") {
    Object.assign(payload, {
      full_status: "completed",
      full_completed_at: input.completedAt,
    });
  } else {
    Object.assign(payload, {
      delta_status: "completed",
      delta_completed_at: input.completedAt,
    });
  }

  const { error } = await deps.db
    .from("user_data_migration_state")
    .upsert(payload as TablesInsert<"user_data_migration_state">, {
      onConflict: "user_id",
    });

  if (error) {
    throw new Error(
      `Failed to persist migration completion state in user_data_migration_state: ${error.message}`,
    );
  }
}
