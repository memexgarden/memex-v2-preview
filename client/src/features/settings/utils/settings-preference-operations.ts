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
import {
  mutateSettingConfig,
  type SettingConfigContext,
} from "./settings-config-mutation";
import {
  getCurrentRouteSettings,
  showSavedMessage,
  updateSettingConfigEffect,
} from "./settings-route-operations";

export async function setSettingEnabled(
  ctx: SettingConfigContext,
  settingId: string,
  enabled: boolean,
) {
  await mutateSettingConfig(ctx, settingId, {
    enabled,
  });
}

function showHighlightColors(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "setState">,
  colors: UserSettings["highlightColors"]["config"]["colors"],
): void {
  const settings = getCurrentRouteSettings(ctx);
  ctx.setState({
    settingsForSettingsRoute: {
      ...settings,
      highlightColors: {
        ...settings.highlightColors,
        config: { ...settings.highlightColors.config, colors },
      },
    },
  });
}

export async function setHighlightColor(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getState" | "setState" | "getInputs"
  >,
  colorId: string,
  value: string,
) {
  const { colors } = getCurrentRouteSettings(ctx).highlightColors.config;
  const id = Number(colorId);
  if (!Number.isFinite(id) || !colors[id]) {
    return;
  }
  ctx.runtime.colorsBeforeChoice ??= colors;
  showHighlightColors(ctx, { ...colors, [id]: { ...colors[id], value } });
  ctx.getInputs().events.emitDetached({
    type: "highlightColorSettingChange",
  });
}

export async function setDefaultHighlightColor(
  ctx: SettingConfigContext,
  colorId: string,
) {
  const defaultColor = Number(colorId);
  if (!Number.isFinite(defaultColor)) {
    return;
  }
  await mutateSettingConfig(ctx, SETTINGS_CONFIG.highlightColors.id, {
    defaultColor,
  });
}

export async function setSearchResultDateFormat(
  ctx: SettingConfigContext,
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
  ctx: SettingConfigContext,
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
  ctx: SettingConfigContext,
  settingId: string,
  blocklist: string[],
) {
  await mutateSettingConfig(ctx, settingId, {
    blocklist,
  });
}

export async function saveBlocklist(
  ctx: SettingConfigContext,
  settingId: string,
  blocklist: string[],
) {
  await setBlocklist(ctx, settingId, blocklist);
}

export async function setFeatureFlagEnabled(
  ctx: SettingConfigContext,
  flagId: FeatureFlagId,
  enabled: boolean,
) {
  await mutateSettingConfig(ctx, SETTINGS_CONFIG.featureFlags.id, {
    [flagId]: enabled,
  });
}

/** Saves the chosen color. A failure restores the colors before the choice. */
export async function saveHighlightColor(
  ctx: SettingConfigContext,
  colorId: string,
  value: string,
) {
  const { highlightColors } = getCurrentRouteSettings(ctx);
  const { colors } = highlightColors.config;
  const id = Number(colorId);
  const colorsBeforeChoice = ctx.runtime.colorsBeforeChoice;
  if (colorsBeforeChoice) {
    ctx.runtime.colorsBeforeChoice = null;
    showHighlightColors(ctx, colorsBeforeChoice);
  }
  await mutateSettingConfig(ctx, SETTINGS_CONFIG.highlightColors.id, {
    colors: Number.isFinite(id)
      ? {
          ...colors,
          [id]: {
            ...colors[id],
            label: colors[id]?.label ?? colorId,
            id: colorId,
            value,
          },
        }
      : colors,
  });
}

export async function setShortcutActionEnabled(
  ctx: SettingConfigContext,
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
  ctx: SettingConfigContext,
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
  ctx: SettingConfigContext,
  item: { id: string; config?: unknown } | undefined,
  enabled: boolean,
): void {
  if (item?.config) {
    void setSettingEnabled(ctx, item.id, enabled);
  }
}

export function selectSidebarTriggerPosition(
  ctx: SettingConfigContext,
  value: string | null,
): void {
  if (value === "top" || value === "bottom") {
    void setSidebarTriggerPosition(ctx, value);
  }
}

export function selectSidebarTriggerSize(
  ctx: SettingConfigContext,
  value: string | null,
): void {
  if (value === "small" || value === "medium" || value === "large") {
    void setSidebarTriggerSize(ctx, value);
  }
}

export function selectSidebarMode(
  ctx: SettingConfigContext,
  value: string | null,
): void {
  if (value === "sideBySide" || value === "overlay") {
    void setSidebarMode(ctx, value);
  }
}

export function setSidebarWidthFromInput(
  ctx: SettingConfigContext,
  nextValue: string,
): void {
  const value = Number(nextValue);
  if (Number.isFinite(value) && value > 0) {
    void setSidebarWidth(ctx, value);
  }
}

export async function setSidebarTriggerPosition(
  ctx: SettingConfigContext,
  position: "top" | "bottom",
) {
  await mutateSettingConfig(ctx, "sidebarTrigger", {
    position,
  });
}

export async function setSidebarTriggerSize(
  ctx: SettingConfigContext,
  size: "small" | "medium" | "large",
) {
  await mutateSettingConfig(ctx, "sidebarTrigger", {
    size,
  });
}

export async function setSidebarMode(
  ctx: SettingConfigContext,
  mode: "sideBySide" | "overlay",
) {
  await mutateSettingConfig(ctx, "sidebarMode", {
    mode,
  });
}

export async function setSidebarWidth(
  ctx: SettingConfigContext,
  width: number,
) {
  await mutateSettingConfig(ctx, "sidebarMode", {
    sidebarWidth: width,
  });
}
