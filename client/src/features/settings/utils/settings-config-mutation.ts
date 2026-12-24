import { Effect } from "effect";
import type {
  PendingSettingConfigMutation,
  SettingsOperationContext,
} from "./settings-operation-context";
import {
  hydrateUserSettingsFromStorage,
  serializeUserSettingsForStorage,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { UserSettings } from "@app/common/features/users/types";
import {
  runAtomicSettingsMutation,
  getAccountSettings,
  getCurrentRouteSettings,
  saveRouteSettingsEffect,
  mergeSettingConfig,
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
export async function mutateSettingConfig(
  ctx: SettingConfigContext,
  settingId: string,
  config: Partial<Record<string, unknown>>,
): Promise<boolean> {
  const mutation: SettingMutation = {
    pendingMutations: ctx.runtime.pendingSettingConfigMutations,
    userId: ctx.deps.globalLogic.state.user?.id,
    settingId,
    config,
  };
  // The save loads missing settings first, and then shows the change.
  if (getAccountSettings(ctx)) showPendingMutation(ctx, mutation);
  let didSave = false;
  await runAtomicSettingsMutation(ctx, () =>
    savePendingMutationEffect(ctx, mutation).pipe(
      Effect.map(() => {
        didSave = true;
      }),
    ),
  ).catch(() => {
    // The task shows and reports the failure after the rollback.
  });
  return didSave;
}

interface SettingMutation {
  /** The changes of the account that asked, also after an account change. */
  pendingMutations: PendingSettingConfigMutation[];
  userId: string | undefined;
  settingId: string;
  config: Partial<Record<string, unknown>>;
  pending?: PendingSettingConfigMutation;
}

function showPendingMutation(
  ctx: SettingConfigContext,
  mutation: SettingMutation,
): PendingSettingConfigMutation {
  const { settingId, config, pendingMutations } = mutation;
  const storedBefore = serializeUserSettingsForStorage(
    getCurrentRouteSettings(ctx),
  )[settingId] as Record<string, unknown> | undefined;
  const previousValues: Record<string, unknown> = {};
  for (const key of Object.keys(config)) {
    previousValues[key] = storedBefore?.[key];
  }
  ctx.setState({
    settingsForSettingsRoute: mergeSettingConfig(ctx, settingId, config),
  });
  const pending = { settingId, config, previousValues };
  mutation.pending = pending;
  pendingMutations.push(pending);
  return pending;
}

/** The save and its rollback finish also after the page closes. */
function savePendingMutationEffect(
  ctx: SettingConfigContext,
  mutation: SettingMutation,
): Effect.Effect<void, unknown> {
  const { pendingMutations, userId } = mutation;
  return saveRouteSettingsEffect(ctx, {
    getSettings: () =>
      settingsWithoutLaterEdits(
        ctx,
        mutation.pending ?? showPendingMutation(ctx, mutation),
        pendingMutations,
      ),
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
  ctx: SettingConfigContext,
  { settingId, config }: PendingSettingConfigMutation,
  pendingMutations: PendingSettingConfigMutation[],
): UserSettings {
  const stored = serializeUserSettingsForStorage(getCurrentRouteSettings(ctx));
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
