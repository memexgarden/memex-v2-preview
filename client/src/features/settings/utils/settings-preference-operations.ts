import { Effect } from "effect";
import {
  getErrorMessage,
  request,
  showToSameAccount,
  type SettingsOperationContext,
} from "./settings-operation-context";
import {
  SETTINGS_CONFIG,
  type ShortcutActionId,
  type UserSettings,
} from "@app/common/features/users/types";
import type { FeatureFlagId } from "@app/common/features/feature-flags/types";
import { mutateSettingConfig } from "./settings-config-mutation";
import {
  getCurrentRouteSettings,
  runAtomicSettingsMutation,
  updateSettingsForSettingsRoute,
  updateHighlightColorsConfig,
  showSavedMessage,
  updateSettingConfigEffect,
} from "./settings-route-operations";

export async function setSettingEnabled(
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
  enabled: boolean,
) {
  await mutateSettingConfig(ctx, settingId, {
    enabled,
  });
}

export async function setHighlightColor(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "getInputs"
  >,
  colorId: string,
  value: string,
) {
  const settings = getCurrentRouteSettings(ctx);
  const colorsDict = settings.highlightColors.config.colors;
  const numId = Number(colorId);
  if (!Number.isFinite(numId) || !colorsDict[numId]) {
    return;
  }
  ctx.setState({
    settingsForSettingsRoute: {
      ...settings,
      highlightColors: {
        ...settings.highlightColors,
        config: {
          ...settings.highlightColors.config,
          colors: {
            ...colorsDict,
            [numId]: {
              ...colorsDict[numId],
              value,
            },
          },
        },
      },
    },
  });
  ctx.getInputs().events.emitDetached({
    type: "highlightColorSettingChange",
  });
}

export async function persistSettings(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
) {
  await runAtomicSettingsMutation(ctx, async () => {
    await updateSettingsForSettingsRoute(ctx, getCurrentRouteSettings(ctx));
  });
}

export async function setDefaultHighlightColor(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  colorId: string,
) {
  const parsed = Number(colorId);
  if (!Number.isFinite(parsed)) {
    return;
  }
  await runAtomicSettingsMutation(ctx, async () => {
    await updateHighlightColorsConfig(ctx, {
      defaultColor: parsed,
    });
  });
}

export async function setSearchResultDateFormat(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  config: {
    shortDatePattern: string;
    longDatePattern: string;
  },
) {
  await mutateSettingConfig(
    ctx,
    SETTINGS_CONFIG.searchResultDateFormat.id,
    config,
  );
}

export function setAIChatOpenRouterApiKey(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getSignal" | "setState" | "runSettingsWrite"
  >,
  openRouterApiKey: string,
): Promise<void> {
  return ctx.runSettingsWrite("updateOpenRouterKey", () =>
    Effect.suspend(() => {
      ctx.setState({ openRouterKeyError: null });
      const { globalLogic, bgModules } = ctx.deps;
      const normalizedKey = openRouterApiKey.trim();
      const currentMaskedKey =
        globalLogic.plugins.settings.state.settings?.aiChat.config.openRouterApiKeyStatus?.maskedKey?.trim();
      if (normalizedKey === currentMaskedKey) {
        return Effect.sync(() => showSavedMessage(ctx));
      }
      return storeOpenRouterApiKey(ctx, () =>
        normalizedKey
          ? bgModules.settings.saveOpenRouterApiKey(normalizedKey)
          : bgModules.settings.removeOpenRouterApiKey(),
      );
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() =>
          ctx.setState({ openRouterKeyError: getErrorMessage(error) }),
        ),
      ),
    ),
  );
}

export function removeAIChatOpenRouterApiKey(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getSignal" | "setState" | "runSettingsWrite"
  >,
): Promise<void> {
  return ctx.runSettingsWrite("updateOpenRouterKey", () => {
    ctx.setState({ openRouterKeyError: null });
    return storeOpenRouterApiKey(ctx, () =>
      ctx.deps.bgModules.settings.removeOpenRouterApiKey(),
    );
  });
}

function storeOpenRouterApiKey(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getSignal" | "setState"
  >,
  store: () => Promise<UserSettings>,
): Effect.Effect<void, unknown> {
  return showToSameAccount(ctx, request(store), (settings) => {
    ctx.setState({ settingsForSettingsRoute: settings });
    showSavedMessage(ctx);
  });
}

export function setAIChatMasterPrompt(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsWrite"
  >,
  masterPrompt: string,
): Promise<void> {
  return ctx.runSettingsWrite("updateMasterPrompt", () =>
    showToSameAccount(
      ctx,
      updateSettingConfigEffect(ctx, SETTINGS_CONFIG.aiChat.id, {
        masterPrompt: masterPrompt.trim().length > 0 ? masterPrompt : "",
      }),
      () => showSavedMessage(ctx),
    ),
  );
}

export async function setBlocklist(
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
  blocklist: string[],
) {
  await mutateSettingConfig(ctx, settingId, {
    blocklist,
  });
}

export async function saveBlocklist(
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
  blocklist: string[],
) {
  await setBlocklist(ctx, settingId, blocklist);
}

export async function setFeatureFlagEnabled(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  flagId: FeatureFlagId,
  enabled: boolean,
) {
  await mutateSettingConfig(ctx, SETTINGS_CONFIG.featureFlags.id, {
    [flagId]: enabled,
  });
}

export async function saveHighlightColor(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  colorId: string,
  value: string,
) {
  await runAtomicSettingsMutation(ctx, async () => {
    await updateHighlightColorsConfig(ctx, {
      colorId,
      colorValue: value,
    });
  });
}

export async function setShortcutActionEnabled(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  actionId: ShortcutActionId,
  enabled: boolean,
) {
  const action = getCurrentRouteSettings(ctx).shortcuts.actions.find(
    (shortcutAction) => shortcutAction.id === actionId,
  );
  if (!action) {
    return;
  }
  await mutateSettingConfig(ctx, action.id, {
    enabled,
    shortcut: action.config.shortcut,
  });
}

export async function setShortcutActionShortcut(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  actionId: ShortcutActionId,
  shortcut: [string, string],
) {
  const action = getCurrentRouteSettings(ctx).shortcuts.actions.find(
    (shortcutAction) => shortcutAction.id === actionId,
  );
  if (!action) {
    return;
  }
  await mutateSettingConfig(ctx, action.id, {
    shortcut,
    enabled: action.config.enabled,
  });
}

export function setConfiguredSettingEnabled(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  item: { id: string; config?: unknown } | undefined,
  enabled: boolean,
): void {
  if (item?.config) {
    void setSettingEnabled(ctx, item.id, enabled);
  }
}

export function selectSidebarTriggerPosition(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  value: string | null,
): void {
  if (value === "top" || value === "bottom") {
    void setSidebarTriggerPosition(ctx, value);
  }
}

export function selectSidebarTriggerSize(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  value: string | null,
): void {
  if (value === "small" || value === "medium" || value === "large") {
    void setSidebarTriggerSize(ctx, value);
  }
}

export function selectSidebarMode(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  value: string | null,
): void {
  if (value === "sideBySide" || value === "overlay") {
    void setSidebarMode(ctx, value);
  }
}

export function setSidebarWidthFromInput(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  nextValue: string,
): void {
  const value = Number(nextValue);
  if (Number.isFinite(value) && value > 0) {
    void setSidebarWidth(ctx, value);
  }
}

export async function setSidebarTriggerPosition(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  position: "top" | "bottom",
) {
  await mutateSettingConfig(ctx, "sidebarTrigger", {
    position,
  });
}

export async function setSidebarTriggerSize(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  size: "small" | "medium" | "large",
) {
  await mutateSettingConfig(ctx, "sidebarTrigger", {
    size,
  });
}

export async function setSidebarMode(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  mode: "sideBySide" | "overlay",
) {
  await mutateSettingConfig(ctx, "sidebarMode", {
    mode,
  });
}

export async function setSidebarWidth(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsTask"
  >,
  width: number,
) {
  await mutateSettingConfig(ctx, "sidebarMode", {
    sidebarWidth: width,
  });
}
