import type { SettingsOperationContext } from "./settings-operation-context";
import {
  hydrateUserSettingsFromStorage,
  serializeUserSettingsForStorage,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import {
  runAtomicSettingsMutation,
  getCurrentRouteSettings,
  updateSettingsForSettingsRoute,
  mergeSettingConfig,
} from "./settings-route-operations";

/**
 * Shows the new value at once, then saves it. A failure restores only the
 * fields this change set, and only while they still hold its value. The
 * saved settings replace the state once the last pending change returns.
 */
export async function mutateSettingConfig(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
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
    await runAtomicSettingsMutation(ctx, async () => {
      try {
        const stored = serializeUserSettingsForStorage(
          getCurrentRouteSettings(ctx),
        );
        // Each save includes only its own edit. Later edits are still
        // visible in the UI and each gets its own write.
        for (const later of ctx.runtime.pendingSettingConfigMutations
          .slice(1)
          .toReversed()) {
          const current = { ...stored[later.settingId] };
          for (const key of Object.keys(later.config)) {
            if (
              JSON.stringify(current[key]) === JSON.stringify(later.config[key])
            ) {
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
        await updateSettingsForSettingsRoute(
          ctx,
          hydrateUserSettingsFromStorage(stored),
          () => ctx.runtime.pendingSettingConfigMutations.length === 1,
        );
      } catch (error) {
        if (!ctx.getSignal().aborted) {
          const storedConfigs = serializeUserSettingsForStorage(
            getCurrentRouteSettings(ctx),
          );
          const restored: Record<string, unknown> = {
            ...storedConfigs[settingId],
          };
          for (const key of Object.keys(config)) {
            const later = ctx.runtime.pendingSettingConfigMutations
              .slice(1)
              .find(
                (entry) =>
                  entry.settingId === settingId &&
                  Object.hasOwn(entry.config, key),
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
            settingsForSettingsRoute:
              hydrateUserSettingsFromStorage(storedConfigs),
          });
        }
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "settings-update-failed",
            errorClass: "yellow",
          },
        });
        throw error;
      } finally {
        ctx.runtime.pendingSettingConfigMutations.splice(
          ctx.runtime.pendingSettingConfigMutations.indexOf(pending),
          1,
        );
      }
    });
    return true;
  } catch {
    // The task records the error after the rollback.
    return false;
  }
}
