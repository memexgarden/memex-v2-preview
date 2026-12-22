import type {
  ManageXSyncInput,
  ManageXSyncOutput,
} from "@app/common/features/x-sync/types";
import { SensitiveSettingHints } from "./types";
import {
  type ActionRibbonItemId,
  type UserDoc,
  type UserSettings,
} from "@app/common/features/users/types";
import type {
  XDeveloperCredentialInput,
  XDeveloperCredentialStatus,
} from "@app/common/features/twitter/x-developer-credentials";
import type { ExtensionManagementServiceInterface } from "../services/types";
import type { SettingsLocalStorage } from "../storage/settings-local-storage";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime";
import type { BackgroundModuleDeps } from "@/background-worker/common";
import { generateUUID } from "@app/common/utils/generate-uuid";
import { LogicWithRPC } from "@/features/web-extension-rpc/stateful-logic/logic";
import {
  SettingsBackgroundEvent,
  SettingsBackgroundRemoteInterface,
  SettingsBackgroundState,
} from "./types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import {
  maskOpenRouterApiKey,
  sanitizeOpenRouterApiKeyForClientSettings,
  sanitizeUserSettingsForProfileCache,
} from "@app/common/features/users/settings-storage";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import { setActionRibbonOrder } from "../utils/action-ribbon-settings";
import { arePersistedSettingsEqual } from "../utils/persisted-settings";
import {
  joinRemoteSettings,
  joinSavedSettings,
} from "../utils/joined-settings";
import {
  joinRuntimeConnections,
  summarizeRuntimeConnections,
} from "../utils/ai-provider-connection-summaries";
import { OpenRouterModelCatalogPlugin } from "./open-router-model-catalog-plugin";
export interface Deps extends BackgroundModuleDeps {
  localSettingsStorage: SettingsLocalStorage;
  extensionManagement: ExtensionManagementServiceInterface;
  getCachedCurrentUser?: () => Promise<UserDoc | null>;
  updateCachedCurrentUserSettings?: (params: {
    userId: string;
    settings: UserSettings;
  }) => Promise<void>;
}
export class SettingsBackgroundLogic extends LogicWithRPC<
  Deps,
  SettingsBackgroundState,
  SettingsBackgroundEvent,
  SettingsBackgroundRemoteInterface,
  { openRouterModels: OpenRouterModelCatalogPlugin }
> {
  private pendingSettingsRefresh: {
    userId: string;
    promise: Promise<UserSettings>;
  } | null = null;
  private openRouterCredentialMutationQueue: Promise<void> = Promise.resolve();
  private xCredentialMutationQueue: Promise<void> = Promise.resolve();
  remoteInterface: SettingsBackgroundRemoteInterface = {
    getSettings: this.getSettings,
    refreshSettings: this.refreshSettings,
    getSettingsForSettingsRoute: this.getSettingsForSettingsRoute,
    updateSettings: this.updateSettings,
    updateSettingsForSettingsRoute: this.updateSettingsForSettingsRoute,
    updateActionRibbonOrder: this.updateActionRibbonOrder,
    saveOpenRouterApiKey: this.saveOpenRouterApiKey,
    removeOpenRouterApiKey: this.removeOpenRouterApiKey,
    manageXSync: this.manageXSync,
    getXDeveloperCredentialStatus: this.getXDeveloperCredentialStatus,
    saveXDeveloperCredentials: this.saveXDeveloperCredentials,
    removeXDeveloperCredentials: this.removeXDeveloperCredentials,
    fetchOpenRouterModels: this.fetchOpenRouterModels,
    generateMcpApiKey: this.generateMcpApiKey,
    getSensitiveSettingHints: this.getSensitiveSettingHints,
    getMcpApiKey: this.getMcpApiKey,
    markMobileAppSeen: this.markMobileAppSeen,
    uninstallSelf: this.uninstallSelf,
    clearLocalAuthToken: this.clearLocalAuthToken.bind(this),
    setLocalSetting: this.setLocalSetting,
    getLocalSetting: this.getLocalSetting,
    events: this.events,
  };
  async clearLocalAuthToken(): Promise<void> {
    this.deps.localSettingsStorage.clearLocalAuthToken();
  }
  constructor(deps: Deps) {
    super({
      deps,
      initialState: {},
      plugins: {
        openRouterModels: (pluginDeps) =>
          new OpenRouterModelCatalogPlugin(pluginDeps),
      },
    });
  }
  async getSettings(): Promise<UserSettings | null> {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("No current user");
    }
    const cachedUser = await this.deps.getCachedCurrentUser?.();
    const cachedSettings =
      cachedUser?.id === user.uid && cachedUser.settings
        ? sanitizeUserSettingsForProfileCache(cachedUser.settings)
        : null;
    const refresh = this.refreshSettings();
    if (cachedSettings) {
      void refresh.catch((error) => {
        this.deps.services.errorHandling.captureError(error, {
          context: "refresh-cached-current-user-settings",
          errorClass: "yellow",
        });
      });
      return cachedSettings;
    }
    return refresh;
  }
  async refreshSettings(
    options: {
      afterPending?: boolean;
    } = {},
  ): Promise<UserSettings> {
    let user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("No current user");
    }
    if (this.pendingSettingsRefresh?.userId === user.uid) {
      if (!options.afterPending) {
        return this.pendingSettingsRefresh.promise;
      }
      await this.pendingSettingsRefresh.promise.catch(() => undefined);
      user = await this.deps.services.auth.getCurrentUser();
      if (!user) {
        throw new Error("No current user");
      }
    }
    const refresh = this.loadFreshSettings(user.uid);
    this.pendingSettingsRefresh = {
      userId: user.uid,
      promise: refresh,
    };
    try {
      return await refresh;
    } finally {
      if (this.pendingSettingsRefresh?.promise === refresh) {
        this.pendingSettingsRefresh = null;
      }
    }
  }
  private async listRuntimeConnectionSummaries(): Promise<
    AiProviderConnectionSummary[]
  > {
    const aiRuntime = this.deps.services.aiRuntime;
    if (!aiRuntime) {
      throw new Error("Provider runtime service is not configured");
    }
    const connections = await aiRuntime.listConnections();
    return summarizeRuntimeConnections(connections);
  }
  private async loadFreshSettings(userId: string): Promise<UserSettings> {
    const cachedUser = await this.deps.getCachedCurrentUser?.();
    const cachedSettings =
      cachedUser?.id === userId ? cachedUser.settings : undefined;
    const aiRuntime = this.deps.services.aiRuntime;
    if (!aiRuntime) {
      throw new Error("Provider runtime service is not configured");
    }
    const connectionRefresh = aiRuntime
      .listConnections()
      .then(async (connections) => {
        const runtimeConnections = summarizeRuntimeConnections(connections);
        if (cachedSettings) {
          const currentUser = await this.deps.services.auth.getCurrentUser();
          if (currentUser?.uid !== userId) {
            throw new Error(
              "Authenticated user changed during settings refresh",
            );
          }
          await this.applyRemoteSettingsUpdate(
            sanitizeUserSettingsForProfileCache(cachedSettings),
            {
              userId,
              runtimeConnections,
            },
          );
        }
        return runtimeConnections;
      });
    const [settingsResult, connectionsResult, accountSettingsResult] =
      await Promise.allSettled([
        this.deps.services.cloudFunctions.callFunction(
          "get-current-user-settings",
          {},
        ),
        connectionRefresh,
        this.deps.storage.user.getCurrentUserSettings(userId),
      ]);
    if (
      accountSettingsResult.status === "rejected" ||
      accountSettingsResult.value == null
    ) {
      const error =
        accountSettingsResult.status === "rejected"
          ? accountSettingsResult.reason
          : new Error("Account settings not found during refresh");
      this.deps.services.errorHandling.captureError(error, {
        context: "load-account-scrollbar-preference",
        errorClass: "yellow",
      });
      throw error;
    }
    if (settingsResult.status === "rejected") {
      throw settingsResult.reason;
    }
    if (connectionsResult.status === "rejected") {
      throw connectionsResult.reason;
    }
    const settings = sanitizeUserSettingsForProfileCache(
      settingsResult.value.settings,
    );
    const runtimeConnections = joinRuntimeConnections(
      settings,
      connectionsResult.value,
    );
    const currentUser = await this.deps.services.auth.getCurrentUser();
    if (currentUser?.uid !== userId) {
      throw new Error("Authenticated user changed during settings refresh");
    }
    return this.applyRemoteSettingsUpdate(
      {
        ...settings,
        hideScrollbars: accountSettingsResult.value.hideScrollbars,
      },
      { userId, runtimeConnections },
    );
  }
  async getSettingsForSettingsRoute(): Promise<UserSettings | null> {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("No current user");
    }
    const settings = await this.deps.storage.user.getCurrentUserSettings(
      user.uid,
    );
    return settings
      ? sanitizeOpenRouterApiKeyForClientSettings(settings)
      : null;
  }
  async getMcpApiKey(): Promise<{ apiKey: string | null }> {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("No current user");
    }
    const settings =
      await this.deps.storage.user.getUserSettingsForSettingsRoute(user.uid);
    return { apiKey: settings?.mcpServer.config.apiKey || null };
  }
  async getSensitiveSettingHints(): Promise<SensitiveSettingHints> {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("No current user");
    }
    const settings =
      await this.deps.storage.user.getUserSettingsForSettingsRoute(user.uid);
    return {
      mcpApiKey: maskOpenRouterApiKey(settings?.mcpServer.config.apiKey ?? ""),
    };
  }
  private async persistSettings(params: {
    settings: UserSettings;
    preserveSensitiveSettings: boolean;
    verifyReadback?: boolean;
  }): Promise<UserSettings> {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("No current user");
    }
    await this.deps.storage.user.setUserSettings(user.uid, params.settings, {
      preserveSensitiveSettings: params.preserveSensitiveSettings,
    });
    const fullSettings =
      await this.deps.storage.user.getUserSettingsForSettingsRoute(user.uid);
    if (!fullSettings) {
      throw new Error("Settings save failed: no persisted settings found");
    }

    // Sanitizing re-serializes the settings, which omits runtime connections.
    const sanitizedFullSettings =
      sanitizeUserSettingsForProfileCache(fullSettings);
    if (
      params.verifyReadback &&
      !arePersistedSettingsEqual(
        sanitizeUserSettingsForProfileCache(params.settings),
        sanitizedFullSettings,
      )
    ) {
      throw new Error(
        "Settings save failed: persisted settings do not match requested update",
      );
    }
    const cachedUser = await this.deps.getCachedCurrentUser?.();
    const sanitizedSettings = joinSavedSettings({
      savedSettings: sanitizedFullSettings,
      requestedSettings: params.settings,
      cachedSettings:
        cachedUser?.id === user.uid ? cachedUser.settings : undefined,
    });
    await this.publishSettings(user.uid, sanitizedSettings);
    return sanitizedSettings;
  }
  private async publishSettings(
    userId: string,
    settings: UserSettings,
  ): Promise<void> {
    await this.deps.updateCachedCurrentUserSettings?.({ userId, settings });
    const currentUser = await this.deps.services.auth.getCurrentUser();
    if (currentUser?.uid === userId) {
      this.events.emitDetached({
        type: "settingsChanged",
        userId,
        settings,
      });
    }
  }
  async updateSettings(settings: UserSettings): Promise<UserSettings> {
    return this.persistSettings({
      settings,
      preserveSensitiveSettings: true,
    });
  }
  async updateActionRibbonOrder(
    order: ActionRibbonItemId[],
  ): Promise<UserSettings> {
    const currentSettings = await this.refreshSettings();
    const nextSettings = setActionRibbonOrder(currentSettings, order);
    return this.persistSettings({
      settings: nextSettings,
      preserveSensitiveSettings: true,
    });
  }
  async updateSettingsForSettingsRoute(
    settings: UserSettings,
  ): Promise<UserSettings> {
    // Preserve the stored secret when this route submits a blank value.
    return this.persistSettings({
      settings,
      preserveSensitiveSettings: true,
      verifyReadback: true,
    });
  }
  private async applyRemoteSettingsUpdate(
    settings: UserSettings,
    options: {
      userId: string;
      runtimeConnections?: AiProviderConnectionSummary[];
    },
  ): Promise<UserSettings> {
    const cachedUser = await this.deps.getCachedCurrentUser?.();
    const mergedSettings = joinRemoteSettings({
      settings,
      cachedSettings:
        cachedUser?.id === options.userId ? cachedUser.settings : undefined,
      runtimeConnections: options.runtimeConnections,
    });
    await this.publishSettings(options.userId, mergedSettings);
    return mergedSettings;
  }
  private enqueueOpenRouterCredentialMutation<T>(
    mutation: () => Promise<T>,
  ): Promise<T> {
    const next = this.openRouterCredentialMutationQueue.then(
      mutation,
      mutation,
    );
    this.openRouterCredentialMutationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
  async saveOpenRouterApiKey(openRouterApiKey: string): Promise<UserSettings> {
    return this.enqueueOpenRouterCredentialMutation(async () => {
      const user = await this.deps.services.auth.getCurrentUser();
      if (!user) throw new Error("No current user");
      const response = await this.deps.services.cloudFunctions.callFunction(
        "manage-openrouter-key",
        {
          action: "save",
          openRouterApiKey,
        },
      );

      // Saving the key creates or updates the chat runtime connection
      // server-side, so refresh the cached runtime connections with it.
      return this.applyRemoteSettingsUpdate(response.settings, {
        userId: user.uid,
        runtimeConnections: await this.listRuntimeConnectionSummaries(),
      });
    });
  }
  async removeOpenRouterApiKey(): Promise<UserSettings> {
    return this.enqueueOpenRouterCredentialMutation(async () => {
      const user = await this.deps.services.auth.getCurrentUser();
      if (!user) throw new Error("No current user");
      const response = await this.deps.services.cloudFunctions.callFunction(
        "manage-openrouter-key",
        {
          action: "remove",
        },
      );
      return this.applyRemoteSettingsUpdate(response.settings, {
        userId: user.uid,
        runtimeConnections: await this.listRuntimeConnectionSummaries(),
      });
    });
  }
  private enqueueXCredentialMutation<T>(
    mutation: () => Promise<T>,
  ): Promise<T> {
    const next = this.xCredentialMutationQueue.then(mutation, mutation);
    this.xCredentialMutationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
  async manageXSync(input: ManageXSyncInput): Promise<ManageXSyncOutput> {
    return this.deps.services.cloudFunctions.callFunction(
      "manage-x-sync",
      input,
    );
  }
  async getXDeveloperCredentialStatus(): Promise<XDeveloperCredentialStatus> {
    const response = await this.deps.services.cloudFunctions.callFunction(
      "manage-x-developer-credentials",
      {
        action: "get",
      },
    );
    return response.credential;
  }
  async saveXDeveloperCredentials(
    credentials: XDeveloperCredentialInput,
  ): Promise<XDeveloperCredentialStatus> {
    return this.enqueueXCredentialMutation(async () => {
      const response = await this.deps.services.cloudFunctions.callFunction(
        "manage-x-developer-credentials",
        {
          action: "save",
          credentials,
        },
      );
      return response.credential;
    });
  }
  async removeXDeveloperCredentials(): Promise<XDeveloperCredentialStatus> {
    return this.enqueueXCredentialMutation(async () => {
      const response = await this.deps.services.cloudFunctions.callFunction(
        "manage-x-developer-credentials",
        {
          action: "remove",
        },
      );
      return response.credential;
    });
  }
  async fetchOpenRouterModels(
    modelIds?: string[],
    options?: {
      requireTools?: boolean;
    },
  ): Promise<OpenRouterModelSummary[]> {
    return this.plugins.openRouterModels.listModels(modelIds, options);
  }
  async setLocalSetting(key: string, value: unknown): Promise<void> {
    await this.deps.localSettingsStorage.set(key, value);
  }
  async getLocalSetting(key: string): Promise<unknown> {
    return this.deps.localSettingsStorage.get(key);
  }
  async generateMcpApiKey(): Promise<{
    apiKey: string;
  }> {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("No current user");
    }
    const apiKey = generateUUID();
    const settings =
      (await this.getSettingsForSettingsRoute()) ?? SETTINGS_CONFIG;
    await this.updateSettingsForSettingsRoute({
      ...settings,
      mcpServer: {
        ...settings.mcpServer,
        config: { ...settings.mcpServer.config, apiKey },
      },
    });
    return {
      apiKey,
    };
  }
  async markMobileAppSeen(): Promise<void> {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      return;
    }
    const storedSettings = await this.getSettingsForSettingsRoute();
    if (
      storedSettings == null ||
      storedSettings.mobileApp.config.lastSeenAt != null
    ) {
      return;
    }
    await this.updateSettingsForSettingsRoute({
      ...storedSettings,
      mobileApp: {
        ...storedSettings.mobileApp,
        config: {
          lastSeenAt: new Date().toISOString(),
        },
      },
    });
  }
  async uninstallSelf(): Promise<void> {
    // Must run before the worker yields: Chrome drops the user gesture this
    // dialog requires. A refused or cancelled dialog must not reach the
    // event below, which unmounts Memex from every open tab.
    await this.deps.extensionManagement.uninstallSelf({
      showConfirmDialog: true,
    });
    await this.events.emit({
      type: "uninstall",
    });
  }
}
