import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import {
  AccountChangedError,
  requireCurrentAccount,
} from "@/features/core/utils/require-current-account";
import {
  reportActionFailure,
  request,
  showToSameAccount,
  type SettingsOperationContext,
} from "./settings-operation-context";
import type { ExpectedAccount } from "../logic/types";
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

/**
 * Stores one settings change at a time, for the account that asked for it. A
 * failure is reported, and only that account sees it.
 */
export function runAtomicSettingsMutation(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getSignal" | "setState" | "runSettingsWrite"
  >,
  save: () => Effect.Effect<void, unknown>,
): Promise<void> {
  const { globalLogic } = ctx.deps;
  const userId = globalLogic.state.user?.id;
  return ctx.runSettingsWrite("settingsMutation", () =>
    save().pipe(
      Effect.andThen(
        Effect.sync(() => {
          if (globalLogic.state.user?.id === userId) showSavedMessage(ctx);
        }),
      ),
      reportActionFailure(ctx, { context: "settings-update-failed", userId }),
      Effect.asVoid,
    ),
  );
}

export type SettingConfig = Partial<Record<string, unknown>>;

export type SettingConfigChange =
  SettingConfig | ((settings: UserSettings) => SettingConfig);

export function getChangedConfig(
  change: SettingConfigChange,
  settings: UserSettings,
): SettingConfig {
  return typeof change === "function" ? change(settings) : change;
}

/** The settings on the page, when they belong to the signed-in account. */
export function getAccountSettings({
  deps: { globalLogic },
  getState,
}: Pick<SettingsOperationContext, "deps" | "getState">):
  UserSettings | undefined {
  return (
    getState().settingsForSettingsRoute ??
    globalLogic.plugins.settings.getSettingsOf(globalLogic.state.user?.id)
  );
}

export function getCurrentRouteSettings(
  ctx: Pick<SettingsOperationContext, "deps" | "getState">,
): UserSettings {
  return getAccountSettings(ctx) ?? SETTINGS_CONFIG;
}

/**
 * Removes the settings, secrets and connections of the previous account from
 * the page. Returns whether the account changed.
 */
export function forgetSettingsOfEarlierAccount(
  ctx: Pick<SettingsOperationContext, "deps" | "runtime" | "setState">,
): boolean {
  const { runtime } = ctx;
  const userId = ctx.deps.globalLogic.state.user?.id;
  if (runtime.settingsUserId === userId) return false;
  runtime.settingsUserId = userId;
  runtime.pendingSettingConfigMutations = [];
  runtime.colorsBeforeChoice = null;
  ctx.setState({
    settingsForSettingsRoute: undefined,
    sensitiveSettingHints: null,
    revealedMcpApiKey: null,
    openRouterKeyError: null,
    aiRuntimePreferences: {},
    aiRuntimeError: null,
    aiRuntimeValidatingConnections: {},
    aiConnectionErrors: {},
    aiProviderConnectionDialog: null,
    xDeveloperCredentialStatus: null,
    xDeveloperCredentialError: null,
    xSyncStatus: null,
    xSyncEstimate: null,
    xSyncError: null,
    // The next account did not ask for the deletion.
    showDeleteAccountConfirmation: false,
    deleteAccountConfirmationText: "",
    deleteAccountState: "pristine",
    deleteAccountError: null,
  });
  return true;
}

export function loadSettingsForSettingsRoute(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsEffect"
  >,
): Promise<void> {
  return ctx.runSettingsEffect("loadSettings", () =>
    showToSameAccount(ctx, readRouteSettings(ctx), (settingsForSettingsRoute) =>
      ctx.setState({ settingsForSettingsRoute }),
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
    const settings = yield* request(() =>
      settingsModule.getSettingsForSettingsRoute(),
    );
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
    showToSameAccount(
      ctx,
      readSensitiveSettingHints(ctx),
      (sensitiveSettingHints) => ctx.setState({ sensitiveSettingHints }),
    ),
  );
}

export function readSensitiveSettingHints({
  deps,
}: Pick<SettingsOperationContext, "deps">) {
  return request(() => deps.bgModules.settings.getSensitiveSettingHints());
}

function persistRouteSettings(
  { deps }: Pick<SettingsOperationContext, "deps">,
  settings: UserSettings,
  account: ExpectedAccount,
) {
  const settingsModule = deps.bgModules.settings;
  return typeof settingsModule.updateSettingsForSettingsRoute === "function"
    ? settingsModule.updateSettingsForSettingsRoute(settings, account)
    : settingsModule.updateSettings(settings, account);
}

/**
 * Without the settings of the account, a change would replace its stored
 * settings with the defaults. A closed page has no new state, so the caller
 * gets the loaded settings.
 */
function requireAccountSettings(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "setState">,
): Effect.Effect<UserSettings, unknown> {
  return Effect.gen(function* () {
    const shownSettings = getAccountSettings(ctx);
    if (shownSettings) return shownSettings;
    const { globalLogic } = ctx.deps;
    const userId = globalLogic.state.user?.id;
    const settings = (yield* readRouteSettings(ctx)) ?? SETTINGS_CONFIG;
    if (globalLogic.state.user?.id !== userId) {
      return yield* Effect.fail(new AccountChangedError());
    }
    ctx.setState({ settingsForSettingsRoute: settings });
    return settings;
  });
}

/**
 * A started save finishes, also after the page closes. The background saves
 * for the account of the session, which changes before the page does.
 */
export function saveRouteSettingsEffect(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "setState">,
  {
    getSettings,
    shouldApplyResult = () => true,
  }: {
    /** Gets the settings of the account, also when the page has none. */
    getSettings: (settings: UserSettings) => UserSettings;
    shouldApplyResult?: () => boolean;
  },
): Effect.Effect<UserSettings, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const { globalLogic, bgModules } = ctx.deps;
      const userId = globalLogic.state.user?.id;
      if (userId !== undefined) {
        yield* requireCurrentAccount(
          { getCurrentUser: () => bgModules.auth.getCurrentAuthUser() },
          userId,
        );
      }
      const settings = yield* requireAccountSettings(ctx);
      const persistedSettings = yield* request(async () => {
        if (globalLogic.state.user?.id !== userId) {
          throw new AccountChangedError();
        }
        return persistRouteSettings(ctx, getSettings(settings), {
          expectedUserId: userId,
        });
      });
      const settingsForSettingsRoute = yield* Effect.try({
        try: () => hydrateUserSettingsFromStorage(persistedSettings),
        catch: (error) => error,
      });
      if (shouldApplyResult() && globalLogic.state.user?.id === userId) {
        ctx.setState({ settingsForSettingsRoute });
      }
      return settingsForSettingsRoute;
    }),
  );
}

export function mergeSettingConfig(
  settings: UserSettings,
  settingId: string,
  config: SettingConfig,
): UserSettings {
  const storedConfigs = serializeUserSettingsForStorage(settings);
  storedConfigs[settingId] = {
    ...storedConfigs[settingId],
    ...config,
  };
  return hydrateUserSettingsFromStorage(storedConfigs);
}

export function updateSettingConfigEffect(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "setState">,
  settingId: string,
  change: SettingConfigChange,
): Effect.Effect<void, unknown> {
  return Effect.asVoid(
    saveRouteSettingsEffect(ctx, {
      getSettings: (settings) =>
        mergeSettingConfig(
          settings,
          settingId,
          getChangedConfig(change, settings),
        ),
    }),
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
