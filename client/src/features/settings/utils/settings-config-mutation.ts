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
  getCurrentRouteSettings,
  saveRouteSettingsEffect,
  mergeSettingConfig,
} from "./settings-route-operations";

type SettingConfigContext = Pick<
  SettingsOperationContext,
  "deps" | "runtime" | "getSignal" | "getState" | "setState" | "runSettingsTask"
>;

/**
 * Shows the new value at once, then saves it. A failure restores only the
 * fields this change set, and only while they still hold its value. The
 * saved settings replace the state once the last pending change returns.
 */
export async function mutateSettingConfig(
  ctx: SettingConfigContext,
  settingId: string,
  config: Partial<Record<string, unknown>>,
): Promise<boolean> {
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
  ctx.runtime.pendingSettingConfigMutations.push(pending);
  try {
    await runAtomicSettingsMutation(ctx, () =>
      Effect.runPromise(savePendingMutationEffect(ctx, pending)),
    );
    return true;
  } catch {
    // The task records the error after the rollback.
    return false;
  }
}

/** The save and the report of its failure finish also after the page closes. */
function savePendingMutationEffect(
  ctx: SettingConfigContext,
  pending: PendingSettingConfigMutation,
): Effect.Effect<void, unknown> {
  const { pendingSettingConfigMutations } = ctx.runtime;
  return saveRouteSettingsEffect(ctx, {
    getSettings: () => settingsWithoutLaterEdits(ctx, pending),
    shouldApplyResult: () => pendingSettingConfigMutations.length === 1,
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() =>
        reportFailedMutation(ctx.deps.bgModules.errorHandling, error),
      ),
    ),
    Effect.tapError(() =>
      Effect.try({
        try: () => restoreFailedMutation(ctx, pending),
        catch: (error) => error,
      }),
    ),
    Effect.ensuring(
      Effect.sync(() => {
        pendingSettingConfigMutations.splice(
          pendingSettingConfigMutations.indexOf(pending),
          1,
        );
      }),
    ),
    Effect.asVoid,
    Effect.uninterruptible,
  );
}

function reportFailedMutation(
  errorHandling: SettingConfigContext["deps"]["bgModules"]["errorHandling"],
  error: unknown,
): void {
  errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: "settings-update-failed",
      errorClass: "yellow",
    },
  });
}

/**
 * Each save includes only its own edit. Later edits are still visible in the
 * UI and each gets its own write.
 */
function settingsWithoutLaterEdits(
  ctx: SettingConfigContext,
  { settingId, config }: PendingSettingConfigMutation,
): UserSettings {
  const stored = serializeUserSettingsForStorage(getCurrentRouteSettings(ctx));
  for (const later of ctx.runtime.pendingSettingConfigMutations
    .slice(1)
    .toReversed()) {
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
): void {
  if (ctx.getSignal().aborted) return;
  const storedConfigs = serializeUserSettingsForStorage(
    getCurrentRouteSettings(ctx),
  );
  const restored: Record<string, unknown> = { ...storedConfigs[settingId] };
  for (const key of Object.keys(config)) {
    const later = ctx.runtime.pendingSettingConfigMutations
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
