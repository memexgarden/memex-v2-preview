import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import {
  request,
  type PendingSettingConfigMutation,
  type SettingsOperationContext,
} from "./settings-operation-context";
import {
  hydrateUserSettingsFromStorage,
  serializeUserSettingsForStorage,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { UserSettings } from "@app/common/features/users/types";
import {
  runAtomicSettingsMutation,
  getAccountSettings,
  getChangedConfig,
  getCurrentRouteSettings,
  saveRouteSettingsEffect,
  mergeSettingConfig,
  type SettingConfigChange,
} from "./settings-route-operations";

export type SettingConfigContext = Pick<
  SettingsOperationContext,
  | "deps"
  | "runtime"
  | "getSignal"
  | "getState"
  | "setState"
  | "runSettingsWrite"
>;

/**
 * Shows the new value at once, then saves it. A failure restores only the
 * fields this change set, and only while they still hold its value. The
 * saved settings replace the state once the last pending change returns. The
 * result is false when the change was not saved.
 */
export function mutateSettingConfigEffect(
  ctx: SettingConfigContext,
  settingId: string,
  change: SettingConfigChange,
): Effect.Effect<boolean> {
  return Effect.suspend(() => {
    const mutation: SettingMutation = {
      pendingMutations: ctx.runtime.pendingSettingConfigMutations,
      userId: ctx.deps.globalLogic.state.user?.id,
      settingId,
      change,
    };
    // The save loads missing settings first, and then shows the change.
    const settings = getAccountSettings(ctx);
    if (settings) {
      mutation.pending = showPendingMutation(ctx, settings, mutation);
      mutation.pendingMutations.push(mutation.pending);
    }
    let didSave = false;
    return request(() =>
      runAtomicSettingsMutation(ctx, () =>
        savePendingMutationEffect(ctx, mutation).pipe(
          Effect.map(() => {
            didSave = true;
          }),
        ),
      ),
    ).pipe(
      // The task shows and reports the failure after the rollback.
      Effect.catch(() => Effect.void),
      Effect.map(() => didSave),
    );
  });
}

/** `mutateSettingConfigEffect` for the public methods of the Logic. */
export function mutateSettingConfig(
  ctx: SettingConfigContext,
  settingId: string,
  change: SettingConfigChange,
): Promise<boolean> {
  return runBoundaryEffect(mutateSettingConfigEffect(ctx, settingId, change));
}

interface SettingMutation {
  /** The changes of the account that asked, also after an account change. */
  pendingMutations: PendingSettingConfigMutation[];
  userId: string | undefined;
  settingId: string;
  change: SettingConfigChange;
  pending?: PendingSettingConfigMutation;
}

function showPendingMutation(
  ctx: SettingConfigContext,
  settings: UserSettings,
  { settingId, change }: SettingMutation,
): PendingSettingConfigMutation {
  const config = getChangedConfig(change, settings);
  const storedBefore = serializeUserSettingsForStorage(settings)[settingId] as
    Record<string, unknown> | undefined;
  const previousValues: Record<string, unknown> = {};
  for (const key of Object.keys(config)) {
    previousValues[key] = storedBefore?.[key];
  }
  ctx.setState({
    settingsForSettingsRoute: mergeSettingConfig(settings, settingId, config),
  });
  return { settingId, config, previousValues };
}

/** The save finishes also after the page closes. An open page rolls back. */
function savePendingMutationEffect(
  ctx: SettingConfigContext,
  mutation: SettingMutation,
): Effect.Effect<void, unknown> {
  const { pendingMutations, userId } = mutation;
  return saveRouteSettingsEffect(ctx, {
    getSettings: (settings) => {
      if (!mutation.pending) {
        mutation.pending = showPendingMutation(ctx, settings, mutation);
        // It is older than the changes made since the settings loaded.
        pendingMutations.unshift(mutation.pending);
      }
      return settingsWithoutLaterEdits(
        settings,
        mutation.pending,
        pendingMutations,
      );
    },
    shouldApplyResult: () => pendingMutations.length === 1,
  }).pipe(
    Effect.tapError(() =>
      Effect.try({
        try: () => {
          if (ctx.deps.globalLogic.state.user?.id !== userId) return;
          if (mutation.pending) {
            restoreFailedMutation(ctx, mutation.pending, pendingMutations);
          }
        },
        catch: (error) => error,
      }),
    ),
    Effect.ensuring(
      Effect.sync(() => {
        if (mutation.pending) {
          pendingMutations.splice(
            pendingMutations.indexOf(mutation.pending),
            1,
          );
        }
      }),
    ),
    Effect.asVoid,
    Effect.uninterruptible,
  );
}

/**
 * Each save includes only its own edit. Later edits are still visible in the
 * UI and each gets its own write.
 */
function settingsWithoutLaterEdits(
  settings: UserSettings,
  { settingId, config }: PendingSettingConfigMutation,
  pendingMutations: PendingSettingConfigMutation[],
): UserSettings {
  const stored = serializeUserSettingsForStorage(settings);
  for (const later of pendingMutations.slice(1).toReversed()) {
    const current = { ...stored[later.settingId] };
    for (const key of Object.keys(later.config)) {
      if (JSON.stringify(current[key]) === JSON.stringify(later.config[key])) {
        if (later.previousValues[key] === undefined) {
          delete current[key];
        } else {
          current[key] = later.previousValues[key];
        }
      }
    }
    stored[later.settingId] = current;
  }
  stored[settingId] = { ...stored[settingId], ...config };
  return hydrateUserSettingsFromStorage(stored);
}

function restoreFailedMutation(
  ctx: SettingConfigContext,
  { settingId, config, previousValues }: PendingSettingConfigMutation,
  pendingMutations: PendingSettingConfigMutation[],
): void {
  if (ctx.getSignal().aborted) return;
  const storedConfigs = serializeUserSettingsForStorage(
    getCurrentRouteSettings(ctx),
  );
  const restored: Record<string, unknown> = { ...storedConfigs[settingId] };
  for (const key of Object.keys(config)) {
    const later = pendingMutations
      .slice(1)
      .find(
        (entry) =>
          entry.settingId === settingId && Object.hasOwn(entry.config, key),
      );
    if (later) {
      later.previousValues[key] = previousValues[key];
      continue;
    }
    if (JSON.stringify(restored[key]) === JSON.stringify(config[key])) {
      if (previousValues[key] === undefined) {
        delete restored[key];
      } else {
        restored[key] = previousValues[key];
      }
    }
  }
  storedConfigs[settingId] = restored;
  ctx.setState({
    settingsForSettingsRoute: hydrateUserSettingsFromStorage(storedConfigs),
  });
}
