import { EXECUTION_LOCK_TTL_MS } from "./migration-constants.ts";
import type {
  MigrationExecutionState,
  MigrationPhase,
  MigrationProgressResponse,
  MigrationSourceKind,
  MigrationState,
  MigrationWarning,
} from "./types.ts";

function createEmptyCounts(): Record<string, number> {
  return {
    user_profiles: 0,
    content_entities: 0,
    user_content_entities: 0,
    user_content_entity_tags: 0,
    user_content_entity_references: 0,
    user_tags: 0,
    user_folders: 0,
    user_prompt_templates: 0,
    assets: 0,
    indexed_entities: 0,
  };
}

export function createInitialState(input: {
  legacyFirebaseUid: string;
  source: MigrationSourceKind;
  targetContentEntityId?: string;
  dryRun: boolean;
  skipIndexing: boolean;
  skipEmbeddings: boolean;
  mode: "full" | "delta";
  cutoffAt?: string;
  since?: string;
}): MigrationState {
  const now = new Date().toISOString();
  return {
    version: 1,
    status: "running",
    phase: "profile",
    legacyFirebaseUid: input.legacyFirebaseUid,
    source: input.source,
    targetContentEntityId: input.targetContentEntityId,
    dryRun: input.dryRun,
    skipIndexing: input.skipIndexing,
    skipEmbeddings: input.skipEmbeddings,
    mode: input.mode,
    cutoffAt: input.cutoffAt,
    since: input.since,
    startedAt: now,
    updatedAt: now,
    cursors: {},
    migratedCounts: createEmptyCounts(),
    firestoreCounts: {
      contentEntities: 0,
      contentSourceEntities: 0,
      tags: 0,
      tagFolders: 0,
      aiChatThreads: 0,
      promptTemplates: 0,
      assets: 0,
      entitlements: 0,
    },
    warnings: [],
  };
}

export function createNotStartedState(input: {
  legacyFirebaseUid: string;
  source: MigrationSourceKind;
  targetContentEntityId?: string;
  dryRun: boolean;
  skipIndexing: boolean;
  skipEmbeddings: boolean;
  mode: "full" | "delta";
  cutoffAt?: string;
  since?: string;
}): MigrationState {
  const state = createInitialState(input);
  state.status = "not_started";
  return state;
}

export function createIdleExecutionState(): MigrationExecutionState {
  return {
    status: "idle",
  };
}

export function createRunningExecutionState(): MigrationExecutionState {
  const now = new Date();
  return {
    status: "running",
    lastStartedAt: now.toISOString(),
    lockExpiresAt: new Date(
      now.getTime() + EXECUTION_LOCK_TTL_MS,
    ).toISOString(),
  };
}

export function withExecutionFinished(
  current: MigrationExecutionState | null,
): MigrationExecutionState {
  return {
    status: "idle",
    lastStartedAt: current?.lastStartedAt,
    lastFinishedAt: new Date().toISOString(),
  };
}

export function isExecutionLocked(
  execution: MigrationExecutionState | null,
): boolean {
  if (!execution || execution.status !== "running") return false;
  if (!execution.lockExpiresAt) return false;
  const expiresAt = Date.parse(execution.lockExpiresAt);
  if (Number.isNaN(expiresAt)) return false;
  return expiresAt > Date.now();
}

export function addWarningToState(
  state: MigrationState,
  warning: MigrationWarning,
): void {
  state.warnings.push(warning);
  if (state.warnings.length > 100) {
    state.warnings = state.warnings.slice(-100);
  }
}

export function toProgressResponse(
  action: "start" | "status" | "process",
  userId: string,
  state: MigrationState,
  execution: MigrationExecutionState,
): MigrationProgressResponse {
  return {
    action,
    userId,
    state,
    execution,
    completed: state.status === "complete" || state.phase === "complete",
    nextSuggestedAction:
      state.status === "running" && state.phase !== "complete"
        ? "process"
        : "none",
  };
}

export function advancePhase(
  state: MigrationState,
  nextPhase: MigrationPhase,
): void {
  state.phase = nextPhase;
  state.updatedAt = new Date().toISOString();
}

export function completeMigration(state: MigrationState): void {
  const now = new Date().toISOString();
  state.phase = "complete";
  state.status = "complete";
  state.completedAt = now;
  state.updatedAt = now;
}
