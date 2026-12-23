import type { WrapperDeps } from "../_shared/wrapper.ts";
import {
  assertSourceOverrideAllowed,
  getChunkSize,
  isMigrationWorkerRequest,
  resolveMigrationSourceKind,
} from "./migration-request.ts";
import {
  persistMigrationRunCompleted,
  persistMigrationRunStarted,
  resolveDeltaSince,
  resolveLegacyFirebaseUid,
} from "./migration-runs.ts";
import {
  assertUserProfileExists,
  readMigrationSnapshot,
  saveMigrationSnapshot,
} from "./migration-snapshot.ts";
import {
  createIdleExecutionState,
  createInitialState,
  createNotStartedState,
  createRunningExecutionState,
  isExecutionLocked,
  toProgressResponse,
  withExecutionFinished,
} from "./migration-state.ts";
import { processMigrationStep } from "./process-step.ts";
import { parseIsoBoundary } from "./time-window.ts";
import type { MigrateInput, MigrationProgressResponse } from "./types.ts";
import { serializeErrorForState } from "./value-normalization.ts";

export async function migrateUserDataFn(
  input: MigrateInput,
  deps: WrapperDeps,
): Promise<MigrationProgressResponse> {
  const userId = deps.userId;
  if (!userId) {
    throw new Error("Authentication required");
  }

  const action = input.action ?? "status";
  if (action !== "status" && !isMigrationWorkerRequest(deps.request)) {
    throw new Error(
      "Migration mutations are restricted to the migration worker",
    );
  }
  const mode: "full" | "delta" = input.mode === "delta" ? "delta" : "full";
  const dryRun = Boolean(input.dryRun);
  const hasSkipIndexingInput = typeof input.skipIndexing === "boolean";
  const skipIndexing = input.skipIndexing === true;
  const hasSkipEmbeddingsInput = typeof input.skipEmbeddings === "boolean";
  const skipEmbeddings = hasSkipEmbeddingsInput
    ? input.skipEmbeddings === true
    : mode === "delta";
  const cutoffAt = parseIsoBoundary(input.cutoffAt, "cutoffAt");
  const requestedSince = parseIsoBoundary(input.since, "since");
  const targetContentEntityId = input.targetContentEntityId?.trim();
  if (
    requestedSince &&
    cutoffAt &&
    Date.parse(requestedSince) > Date.parse(cutoffAt)
  ) {
    throw new Error('"since" cannot be after "cutoffAt".');
  }
  const sourceOverride = input.sourceOverride;

  if (action === "status") {
    const { state, execution } = await readMigrationSnapshot(deps, userId);
    if (!state) {
      const legacyFirebaseUid = await resolveLegacyFirebaseUid(
        deps,
        userId,
        input.legacyFirebaseUid,
      );
      if (!legacyFirebaseUid) {
        const effectiveSince =
          mode === "delta"
            ? await resolveDeltaSince(deps, userId, requestedSince)
            : requestedSince;
        if (mode === "delta" && !effectiveSince) {
          throw new Error('Delta mode requires "since" timestamp.');
        }
        if (
          effectiveSince &&
          cutoffAt &&
          Date.parse(effectiveSince) > Date.parse(cutoffAt)
        ) {
          throw new Error('"since" cannot be after "cutoffAt".');
        }
        return toProgressResponse(
          "status",
          userId,
          createNotStartedState({
            // Keep legacyFirebaseUid optional for status probing when migration identity is unknown.
            // This value is never used to execute migration without an explicit start.
            legacyFirebaseUid: userId,
            source: input.source ?? "firebase-production",
            dryRun,
            skipIndexing,
            skipEmbeddings,
            mode,
            cutoffAt,
            since: effectiveSince,
            targetContentEntityId,
          }),
          execution,
        );
      }
      const effectiveSince =
        mode === "delta"
          ? await resolveDeltaSince(deps, userId, requestedSince)
          : requestedSince;
      if (mode === "delta" && !effectiveSince) {
        throw new Error('Delta mode requires "since" timestamp.');
      }
      if (
        effectiveSince &&
        cutoffAt &&
        Date.parse(effectiveSince) > Date.parse(cutoffAt)
      ) {
        throw new Error('"since" cannot be after "cutoffAt".');
      }
      return toProgressResponse(
        "status",
        userId,
        createNotStartedState({
          legacyFirebaseUid,
          source: input.source ?? "firebase-production",
          dryRun,
          skipIndexing,
          skipEmbeddings,
          mode,
          cutoffAt,
          since: effectiveSince,
          targetContentEntityId,
        }),
        execution,
      );
    }
    return toProgressResponse("status", userId, state, execution);
  }

  if (action === "start") {
    await assertUserProfileExists(deps, userId);
    const source = resolveMigrationSourceKind(input);
    if (sourceOverride) {
      assertSourceOverrideAllowed(deps.request);
    }
    const { state: existing, execution } = await readMigrationSnapshot(
      deps,
      userId,
    );
    const legacyFirebaseUid = await resolveLegacyFirebaseUid(
      deps,
      userId,
      input.legacyFirebaseUid ?? existing?.legacyFirebaseUid,
    );
    if (!legacyFirebaseUid) {
      throw new Error(
        "Missing legacyFirebaseUid. Provide it in request or set user_profiles.settings.legacyFirebaseUid.",
      );
    }
    if (
      input.reuseCompleted === true &&
      cutoffAt &&
      existing?.status === "complete" &&
      existing.legacyFirebaseUid === legacyFirebaseUid &&
      (existing.source ?? "firebase-production") === source &&
      existing.mode === mode &&
      existing.cutoffAt === cutoffAt &&
      existing.since === requestedSince &&
      existing.dryRun === dryRun &&
      Boolean(existing.skipIndexing) === skipIndexing &&
      Boolean(existing.skipEmbeddings) === skipEmbeddings &&
      existing.targetContentEntityId === targetContentEntityId
    ) {
      return toProgressResponse("start", userId, existing, execution);
    }
    if (
      existing &&
      (existing.status === "running" || existing.status === "failed") &&
      existing.legacyFirebaseUid === legacyFirebaseUid
    ) {
      if (input.mode && existing.mode !== mode) {
        throw new Error(
          `Migration already running in mode "${existing.mode}".`,
        );
      }
      if ((existing.source ?? "firebase-production") !== source) {
        throw new Error(
          `Migration already running with source "${existing.source ?? "firebase-production"}".`,
        );
      }
      if (cutoffAt && existing.cutoffAt !== cutoffAt) {
        throw new Error("Migration already running with a different cutoffAt.");
      }
      if (requestedSince && existing.since !== requestedSince) {
        throw new Error("Migration already running with a different since.");
      }
      if (
        hasSkipIndexingInput &&
        Boolean(existing.skipIndexing) !== skipIndexing
      ) {
        throw new Error(
          "Migration already running with different skipIndexing.",
        );
      }
      if (
        hasSkipEmbeddingsInput &&
        Boolean(existing.skipEmbeddings) !== skipEmbeddings
      ) {
        throw new Error(
          "Migration already running with different skipEmbeddings.",
        );
      }
      if (
        targetContentEntityId &&
        existing.targetContentEntityId !== targetContentEntityId
      ) {
        throw new Error(
          "Migration already running with a different targetContentEntityId.",
        );
      }
      if (existing.status === "failed") {
        existing.status = "running";
        delete existing.error;
        existing.updatedAt = new Date().toISOString();
        const idleExecution = createIdleExecutionState();
        await saveMigrationSnapshot(deps, userId, {
          state: existing,
          execution: idleExecution,
        });
        return toProgressResponse("start", userId, existing, idleExecution);
      }
      return toProgressResponse("start", userId, existing, execution);
    }

    const effectiveSince =
      mode === "delta"
        ? await resolveDeltaSince(deps, userId, requestedSince)
        : requestedSince;
    const effectiveCutoffAt = cutoffAt ?? new Date().toISOString();
    if (mode === "delta" && !effectiveSince) {
      throw new Error('Delta mode requires "since" timestamp.');
    }
    if (
      effectiveSince &&
      effectiveCutoffAt &&
      Date.parse(effectiveSince) > Date.parse(effectiveCutoffAt)
    ) {
      throw new Error('"since" cannot be after "cutoffAt".');
    }

    const state = createInitialState({
      legacyFirebaseUid,
      source,
      dryRun,
      skipIndexing,
      skipEmbeddings,
      mode,
      cutoffAt: effectiveCutoffAt,
      since: effectiveSince,
      targetContentEntityId,
    });
    await persistMigrationRunStarted(deps, {
      userId,
      legacyFirebaseUid,
      mode,
      startedAt: state.startedAt,
      cutoffAt: effectiveCutoffAt,
      since: effectiveSince,
    });
    await saveMigrationSnapshot(deps, userId, {
      state,
      execution: createIdleExecutionState(),
    });
    return toProgressResponse(
      "start",
      userId,
      state,
      createIdleExecutionState(),
    );
  }

  if (action === "process") {
    await assertUserProfileExists(deps, userId);
    const source = resolveMigrationSourceKind(input);
    if (sourceOverride) {
      assertSourceOverrideAllowed(deps.request);
    }
    const { profile, state, execution } = await readMigrationSnapshot(
      deps,
      userId,
    );
    if (!state) {
      throw new Error(
        'Migration has not been started. Call action="start" first.',
      );
    }
    if (!profile.updatedAt) {
      throw new Error("Migration profile is missing its update timestamp");
    }
    const requestedLegacyFirebaseUid = input.legacyFirebaseUid?.trim();
    if (
      requestedLegacyFirebaseUid &&
      state.legacyFirebaseUid !== requestedLegacyFirebaseUid
    ) {
      throw new Error(
        `Current migration is for ${state.legacyFirebaseUid}; requested ${requestedLegacyFirebaseUid}.`,
      );
    }
    if (input.mode && state.mode !== mode) {
      throw new Error(
        `Current migration mode is "${state.mode}". Requested "${mode}".`,
      );
    }
    if ((state.source ?? "firebase-production") !== source) {
      throw new Error(
        `Current migration source is "${state.source ?? "firebase-production"}". Requested "${source}".`,
      );
    }
    if (cutoffAt && state.cutoffAt !== cutoffAt) {
      throw new Error("Current migration cutoffAt does not match request.");
    }
    if (requestedSince && state.since !== requestedSince) {
      throw new Error("Current migration since does not match request.");
    }
    if (hasSkipIndexingInput && Boolean(state.skipIndexing) !== skipIndexing) {
      throw new Error("Current migration skipIndexing does not match request.");
    }
    if (
      hasSkipEmbeddingsInput &&
      Boolean(state.skipEmbeddings) !== skipEmbeddings
    ) {
      throw new Error(
        "Current migration skipEmbeddings does not match request.",
      );
    }
    if (
      targetContentEntityId &&
      state.targetContentEntityId !== targetContentEntityId
    ) {
      throw new Error(
        "Current migration targetContentEntityId does not match request.",
      );
    }
    if (isExecutionLocked(execution)) {
      return toProgressResponse("process", userId, state, execution);
    }

    const runningExecution = createRunningExecutionState();
    const acquired = await saveMigrationSnapshot(deps, userId, {
      execution: runningExecution,
      expectedProfile: {
        settings: profile.settings,
        updatedAt: profile.updatedAt,
      },
    });
    if (!acquired) {
      const latest = await readMigrationSnapshot(deps, userId);
      if (!latest.state) throw new Error("Migration state was removed");
      return toProgressResponse(
        "process",
        userId,
        latest.state,
        latest.execution,
      );
    }

    const pageSize = getChunkSize(input);
    try {
      const nextState = await processMigrationStep(
        deps,
        state,
        pageSize,
        sourceOverride,
      );
      if (nextState.status === "complete" || nextState.phase === "complete") {
        await persistMigrationRunCompleted(deps, {
          userId,
          legacyFirebaseUid: nextState.legacyFirebaseUid,
          mode: nextState.mode,
          completedAt: nextState.completedAt ?? new Date().toISOString(),
          cutoffAt: nextState.cutoffAt,
        });
      }
      const idleExecution = withExecutionFinished(runningExecution);
      await saveMigrationSnapshot(deps, userId, {
        state: nextState,
        execution: idleExecution,
      });
      return toProgressResponse("process", userId, nextState, idleExecution);
    } catch (error) {
      state.status = "failed";
      state.error = serializeErrorForState(error);
      state.updatedAt = new Date().toISOString();
      await saveMigrationSnapshot(deps, userId, {
        state,
        execution: withExecutionFinished(runningExecution),
      });
      throw error;
    }
  }

  throw new Error(`Unsupported action "${action}". Use start/status/process.`);
}
