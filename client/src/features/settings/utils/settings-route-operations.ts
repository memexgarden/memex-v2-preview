import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { SettingsOperationContext } from "./settings-operation-context";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";
import {
  hydrateUserSettingsFromStorage,
  serializeUserSettingsForStorage,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import { matchesSettingsSearch } from "./settings-search";

export async function runAtomicSettingsMutation(
  ctx: Pick<
    SettingsOperationContext,
    "runtime" | "getSignal" | "setState" | "runSettingsTask"
  >,
  mutation: () => Promise<void>,
): Promise<void> {
  await ctx.runSettingsTask("settingsMutation", async () => {
    await mutation();
    if (!ctx.getSignal().aborted) showSavedMessage(ctx);
  });
}

export function getCurrentRouteSettings(
  ctx: Pick<SettingsOperationContext, "deps" | "getState">,
): UserSettings {
  return (
    ctx.getState().settingsForSettingsRoute ??
    ctx.deps.globalLogic.plugins.settings.state.settings ??
    SETTINGS_CONFIG
  );
}

export function loadSettingsForSettingsRoute(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsEffect"
  >,
): Promise<void> {
  return ctx.runSettingsEffect("loadSettings", () =>
    readRouteSettings(ctx).pipe(
      Effect.map((settingsForSettingsRoute) =>
        ctx.setState({ settingsForSettingsRoute }),
      ),
    ),
  );
}

/**
 * Reads the full settings. A change made while the read was in flight is
 * newer than the read; its own save puts the stored settings in place.
 */
export function readRouteSettings(
  ctx: Pick<SettingsOperationContext, "deps" | "getState">,
): Effect.Effect<UserSettings | undefined, unknown> {
  return Effect.gen(function* () {
    const settingsBeforeRead = ctx.getState().settingsForSettingsRoute;
    const settingsModule = ctx.deps.bgModules?.settings;
    if (typeof settingsModule?.getSettingsForSettingsRoute !== "function") {
      return settingsBeforeRead;
    }
    const settings = yield* Effect.tryPromise({
      try: () => settingsModule.getSettingsForSettingsRoute(),
      catch: (error) => error,
    });
    const currentSettings = ctx.getState().settingsForSettingsRoute;
    if (currentSettings !== settingsBeforeRead) return currentSettings;
    if (!settings) return undefined;
    return yield* Effect.try({
      try: () => hydrateUserSettingsFromStorage(settings),
      catch: (error) => error,
    });
  });
}

export function loadSensitiveSettingHints(
  ctx: Pick<SettingsOperationContext, "deps" | "setState">,
): Promise<void> {
  return runBoundaryEffect(
    readSensitiveSettingHints(ctx).pipe(
      Effect.map((sensitiveSettingHints) =>
        ctx.setState({ sensitiveSettingHints }),
      ),
    ),
  );
}

export function readSensitiveSettingHints({
  deps,
}: Pick<SettingsOperationContext, "deps">) {
  return Effect.tryPromise({
    try: () => deps.bgModules.settings.getSensitiveSettingHints(),
    catch: (error) => error,
  });
}

function persistRouteSettings(
  { deps }: Pick<SettingsOperationContext, "deps">,
  settings: UserSettings,
) {
  const settingsModule = deps.bgModules.settings;
  return typeof settingsModule.updateSettingsForSettingsRoute === "function"
    ? settingsModule.updateSettingsForSettingsRoute(settings)
    : settingsModule.updateSettings(settings);
}

export function updateSettingsForSettingsRoute(
  ctx: Pick<SettingsOperationContext, "deps" | "setState">,
  settings: UserSettings,
): Promise<UserSettings> {
  return Effect.runPromise(
    saveRouteSettingsEffect(ctx, { getSettings: () => settings }),
  );
}

/** A started save finishes, also after the page closes. */
export function saveRouteSettingsEffect(
  ctx: Pick<SettingsOperationContext, "deps" | "setState">,
  {
    getSettings,
    shouldApplyResult = () => true,
  }: {
    getSettings: () => UserSettings;
    shouldApplyResult?: () => boolean;
  },
): Effect.Effect<UserSettings, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const settings = yield* Effect.try({
        try: getSettings,
        catch: (error) => error,
      });
      const persistedSettings = yield* Effect.tryPromise({
        try: () => persistRouteSettings(ctx, settings),
        catch: (error) => error,
      });
      const settingsForSettingsRoute = yield* Effect.try({
        try: () => hydrateUserSettingsFromStorage(persistedSettings),
        catch: (error) => error,
      });
      if (shouldApplyResult()) ctx.setState({ settingsForSettingsRoute });
      return settingsForSettingsRoute;
    }),
  );
}

export function mergeSettingConfig(
  ctx: Pick<SettingsOperationContext, "deps" | "getState">,
  settingId: string,
  config: Partial<Record<string, unknown>>,
): UserSettings {
  const storedConfigs = serializeUserSettingsForStorage(
    getCurrentRouteSettings(ctx),
  );
  storedConfigs[settingId] = {
    ...storedConfigs[settingId],
    ...config,
  };
  return hydrateUserSettingsFromStorage(storedConfigs);
}

export function updateSettingConfigEffect(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "setState">,
  settingId: string,
  config: Partial<Record<string, unknown>>,
): Effect.Effect<void, unknown> {
  return Effect.asVoid(
    saveRouteSettingsEffect(ctx, {
      getSettings: () => mergeSettingConfig(ctx, settingId, config),
    }),
  );
}

export async function updateSettingConfig(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "setState">,
  settingId: string,
  config: Partial<Record<string, unknown>>,
): Promise<UserSettings> {
  return updateSettingsForSettingsRoute(
    ctx,
    mergeSettingConfig(ctx, settingId, config),
  );
}

export async function updateHighlightColorsConfig(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "setState">,
  config: {
    defaultColor?: number;
    colorId?: string;
    colorValue?: string;
  },
): Promise<UserSettings> {
  const storedConfigs = serializeUserSettingsForStorage(
    getCurrentRouteSettings(ctx),
  );
  const highlightColorsId = SETTINGS_CONFIG.highlightColors.id;
  const currentConfig = storedConfigs[highlightColorsId] as
    | {
        colors?: Record<
          number,
          {
            id: string;
            label: string;
            value: string;
          }
        >;
      }
    | undefined;
  const updatedColors = {
    ...(currentConfig?.colors ?? {}),
  };
  if (config.colorId !== undefined && config.colorValue !== undefined) {
    const numId = Number(config.colorId);
    if (Number.isFinite(numId)) {
      const existingColor = updatedColors[numId];
      updatedColors[numId] = {
        ...existingColor,
        id: config.colorId,
        value: config.colorValue,
        label: existingColor?.label ?? config.colorId,
      };
    }
  }
  storedConfigs[highlightColorsId] = {
    ...storedConfigs[highlightColorsId],
    colors: updatedColors,
    ...(config.defaultColor !== undefined
      ? {
          defaultColor: config.defaultColor,
        }
      : {}),
  };
  return updateSettingsForSettingsRoute(
    ctx,
    hydrateUserSettingsFromStorage(storedConfigs),
  );
}

export function showSavedMessage(
  ctx: Pick<SettingsOperationContext, "runtime" | "getSignal" | "setState">,
) {
  if (ctx.getSignal().aborted) return;
  if (ctx.runtime.savedMessageTimeout) {
    clearTimeout(ctx.runtime.savedMessageTimeout);
  }
  ctx.setState({
    showSavedMessage: true,
  });
  ctx.runtime.savedMessageTimeout = setTimeout(() => {
    ctx.setState({
      showSavedMessage: false,
    });
    ctx.runtime.savedMessageTimeout = null;
  }, 2000);
}

export function openSearchLink(
  ctx: Pick<SettingsOperationContext, "setState">,
  query: string,
) {
  ctx.setState({
    searchLinkQuery: query,
  });
}

export function clearSearchLink(
  ctx: Pick<SettingsOperationContext, "setState">,
) {
  ctx.setState({
    searchLinkQuery: null,
  });
}

export function setSearchQuery(
  ctx: Pick<SettingsOperationContext, "setState">,
  query: string,
) {
  ctx.setState({
    searchQuery: query,
  });
}

export function handleUIEvent(
  ctx: Pick<SettingsOperationContext, "setState">,
  event: ExtUIEvent,
) {
  if (event.type !== "updateSettingsSearchQuery") {
    return;
  }
  openSearchLink(ctx, event.searchQuery);
}

export function matchesSearch(
  ctx: Pick<SettingsOperationContext, "getState">,
  text: string,
  query?: string,
): boolean {
  return matchesSettingsSearch(text, query ?? ctx.getState().searchQuery);
}
