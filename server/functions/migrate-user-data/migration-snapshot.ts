// Rows built from untyped Firestore documents are cast to the insert type of
// their table at each write; Postgres checks the columns.
import type { Json } from "@app/common/features/core/database/database.types.ts";
import type { WrapperDeps } from "../_shared/wrapper.ts";
import {
  MIGRATION_EXECUTION_KEY,
  MIGRATION_SETTINGS_KEY,
} from "./migration-constants.ts";
import { createIdleExecutionState } from "./migration-state.ts";
import { parseIsoBoundary } from "./time-window.ts";
import type { MigrationExecutionState, MigrationState } from "./types.ts";

export async function maybeGetAuthUserEmail(
  deps: WrapperDeps,
  userId: string,
): Promise<string | null> {
  const { user, error } = await deps.services.authAdmin.getUserById(userId);
  if (error) throw error;
  return user?.email ?? null;
}

function normalizeProfileSettings(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
}

function getStateFromSettings(
  settings: Record<string, unknown>,
): MigrationState | null {
  const raw = settings[MIGRATION_SETTINGS_KEY];
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<MigrationState>;
  if (
    candidate.version !== 1 ||
    typeof candidate.legacyFirebaseUid !== "string" ||
    typeof candidate.phase !== "string" ||
    typeof candidate.status !== "string"
  ) {
    return null;
  }
  const normalized = { ...candidate } as MigrationState;
  normalized.skipIndexing = Boolean(normalized.skipIndexing);
  normalized.skipEmbeddings = Boolean(normalized.skipEmbeddings);
  normalized.mode = normalized.mode === "delta" ? "delta" : "full";
  if (normalized.cutoffAt) {
    normalized.cutoffAt = parseIsoBoundary(
      normalized.cutoffAt,
      "state.cutoffAt",
    );
  }
  if (normalized.since) {
    normalized.since = parseIsoBoundary(normalized.since, "state.since");
  }
  return normalized;
}

function getExecutionFromSettings(
  settings: Record<string, unknown>,
): MigrationExecutionState {
  const raw = settings[MIGRATION_EXECUTION_KEY];
  if (!raw || typeof raw !== "object") {
    return createIdleExecutionState();
  }
  const candidate = raw as Partial<MigrationExecutionState>;
  if (candidate.status !== "idle" && candidate.status !== "running") {
    return createIdleExecutionState();
  }
  return {
    status: candidate.status,
    lockExpiresAt: candidate.lockExpiresAt,
    lastStartedAt: candidate.lastStartedAt,
    lastFinishedAt: candidate.lastFinishedAt,
  };
}

export async function readProfileSettings(
  deps: WrapperDeps,
  userId: string,
): Promise<{ settings: Record<string, unknown>; updatedAt?: string }> {
  const { data, error } = await deps.db
    .from("user_profiles")
    .select("settings, updated_at")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return {
    settings: normalizeProfileSettings(data?.settings),
    updatedAt: data?.updated_at,
  };
}

export async function saveMigrationSnapshot(
  deps: WrapperDeps,
  userId: string,
  input: {
    state?: MigrationState;
    execution?: MigrationExecutionState;
    expectedProfile?: {
      settings: Record<string, unknown>;
      updatedAt: string;
    };
  },
): Promise<boolean> {
  const { settings } =
    input.expectedProfile ?? (await readProfileSettings(deps, userId));
  const nextSettings = {
    ...settings,
    ...(input.state ? { [MIGRATION_SETTINGS_KEY]: input.state } : {}),
    ...(input.execution ? { [MIGRATION_EXECUTION_KEY]: input.execution } : {}),
  };
  const update = deps.db
    .from("user_profiles")
    .update({
      settings: nextSettings as Json,
      updated_at: new Date().toISOString(),
    })
    .eq("id", userId);
  if (input.expectedProfile) {
    const { data, error } = await update
      .eq("updated_at", input.expectedProfile.updatedAt)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    return data != null;
  }
  const { error } = await update;
  if (error) throw error;
  return true;
}

export async function readMigrationSnapshot(
  deps: WrapperDeps,
  userId: string,
): Promise<{
  profile: Awaited<ReturnType<typeof readProfileSettings>>;
  state: MigrationState | null;
  execution: MigrationExecutionState;
}> {
  const profile = await readProfileSettings(deps, userId);
  return {
    profile,
    state: getStateFromSettings(profile.settings),
    execution: getExecutionFromSettings(profile.settings),
  };
}

export async function assertUserProfileExists(
  deps: WrapperDeps,
  userId: string,
): Promise<void> {
  const { data, error } = await deps.db
    .from("user_profiles")
    .select("id")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  if (data?.id) return;

  const authEmail = await maybeGetAuthUserEmail(deps, userId);
  const nowIso = new Date().toISOString();
  const { error: upsertError } = await deps.db.from("user_profiles").upsert({
    id: userId,
    email: authEmail ?? `${userId}@memex.migrated`,
    settings: {},
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (upsertError) throw upsertError;
}
