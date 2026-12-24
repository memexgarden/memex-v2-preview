import { Effect } from "effect";
import { loadFreshSettings } from "../utils/load-fresh-settings";
import {
  cacheRead,
  runCacheRead,
  startCacheRead,
} from "@/features/core/utils/cache-read";
import type {
  ManageXSyncInput,
  ManageXSyncOutput,
} from "@app/common/features/x-sync/types";
import {
  SensitiveSettingHints,
  SettingsBackgroundEvent,
  SettingsBackgroundRemoteInterface,
  SettingsBackgroundState,
} from "./types";
import {
  type ActionRibbonItemId,
  type UserDoc,
  type UserSettings,
  SETTINGS_CONFIG,
} from "@app/common/features/users/types";
import type {
  XDeveloperCredentialInput,
  XDeveloperCredentialStatus,
} from "@app/common/features/twitter/types";
import type { ExtensionManagementServiceInterface } from "../services/types";
import type { SettingsLocalStorage } from "../storage/settings-local-storage";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import {
  maskOpenRouterApiKey,
  sanitizeOpenRouterApiKeyForClientSettings,
  sanitizeUserSettingsForProfileCache,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import { setActionRibbonOrder } from "../utils/action-ribbon-settings";
import { arePersistedSettingsEqual } from "../utils/persisted-settings";
import {
  joinRemoteSettings,
  joinSavedSettings,
} from "../utils/joined-settings";
import { summarizeRuntimeConnections } from "../utils/ai-provider-connection-summaries";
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
    detached: boolean;
    cancel(): void;
  } | null = null;
  private openRouterCredentialMutationQueue: Promise<void> = Promise.resolve();
  private xCredentialMutationQueue: Promise<void> = Promise.resolve();
  remoteInterface: SettingsBackgroundRemoteInterface =
    this.createRemoteInterface({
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
      refreshOpenRouterModels: this.refreshOpenRouterModels,
      generateMcpApiKey: this.generateMcpApiKey,
      getSensitiveSettingHints: this.getSensitiveSettingHints,
      getMcpApiKey: this.getMcpApiKey,
      markMobileAppSeen: this.markMobileAppSeen,
      uninstallSelf: this.uninstallSelf,
      clearLocalAuthToken: this.clearLocalAuthToken,
      setLocalSetting: this.setLocalSetting,
      getLocalSetting: this.getLocalSetting,
      events: this.events,
    });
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
  getSettings(): Promise<UserSettings | null> {
    return this.withRpcReadSignal((signal) =>
      runCacheRead(
        Effect.gen({ self: this }, function* () {
          const user = yield* cacheRead(() =>
            this.deps.services.auth.getCurrentUser(),
          );
          if (!user) return yield* Effect.fail(new Error("No current user"));
          const cached = yield* this.cachedUser();
          const settings =
            cached?.id === user.uid && cached.settings
              ? sanitizeUserSettingsForProfileCache(cached.settings)
              : null;
          yield* this.checkRefreshAccount(user.uid);
          const refresh = this.sharedRefresh(user.uid, !!settings);
          return settings ?? (yield* cacheRead(() => refresh));
        }),
        signal,
      ),
    );
  }

  private cachedUser() {
    const get = this.deps.getCachedCurrentUser;
    return get ? cacheRead(() => get()) : Effect.succeed(null);
  }

  private checkRefreshAccount(userId: string) {
    return cacheRead(() => this.deps.services.auth.getCurrentUser()).pipe(
      Effect.flatMap((user) =>
        user?.uid === userId
          ? Effect.void
          : Effect.fail(
              new Error("Authenticated user changed during settings refresh"),
            ),
      ),
    );
  }

  refreshSettings(
    options: { afterPending?: boolean } = {},
  ): Promise<UserSettings> {
    return this.withRpcReadSignal((signal) =>
      runCacheRead(
        Effect.gen({ self: this }, function* () {
          const user = yield* cacheRead(() =>
            this.deps.services.auth.getCurrentUser(),
          );
          if (!user) return yield* Effect.fail(new Error("No current user"));
          const pending = this.pendingSettingsRefresh;
          if (options.afterPending && pending?.userId === user.uid) {
            // A requested refresh still runs when its predecessor failed.
            yield* Effect.result(cacheRead(() => pending.promise));
            yield* this.checkRefreshAccount(user.uid);
          }
          return yield* cacheRead(() => this.sharedRefresh(user.uid, false));
        }),
        signal,
      ),
    );
  }

  private sharedRefresh(userId: string, detached: boolean) {
    const pending = this.pendingSettingsRefresh;
    if (pending?.userId === userId) {
      pending.detached ||= detached;
      return pending.promise;
    }
    if (pending) {
      pending.detached = false;
      pending.cancel();
    }
    const owner = this.signal;
    const read = startCacheRead(
      loadFreshSettings({
        userId,
        deps: this.deps,
        checkAccount: this.checkRefreshAccount(userId),
        publish: (settings) => this.publishSettings(userId, settings),
      }),
      owner,
    );
    const refresh = read.promise.finally(() => {
      if (this.pendingSettingsRefresh?.promise === refresh)
        this.pendingSettingsRefresh = null;
    });
    const entry = { userId, promise: refresh, detached, cancel: read.cancel };
    this.pendingSettingsRefresh = entry;
    void refresh.catch((error) => {
      if (entry.detached && !owner.aborted)
        this.deps.services.errorHandling.captureError(error, {
          context: "refresh-cached-current-user-settings",
          errorClass: "yellow",
        });
    });
    return refresh;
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
  /** Reads for the signed-in user. The caller or a cleanup can stop it. */
  private readForCurrentUser<A>(
    read: (userId: string, signal: AbortSignal) => Promise<A>,
  ): Promise<A> {
    return this.withRpcReadSignal((signal) =>
      runCacheRead(
        Effect.gen({ self: this }, function* () {
          const user = yield* cacheRead(() =>
            this.deps.services.auth.getCurrentUser(),
          );
          if (!user) return yield* Effect.fail(new Error("No current user"));
          return yield* cacheRead((readSignal) => read(user.uid, readSignal));
        }),
        signal,
      ),
    );
  }

  async getSettingsForSettingsRoute(): Promise<UserSettings | null> {
    const settings = await this.readForCurrentUser((userId, signal) =>
      this.deps.storage.user.getCurrentUserSettings(userId, { signal }),
    );
    return settings
      ? sanitizeOpenRouterApiKeyForClientSettings(settings)
      : null;
  }
  async getMcpApiKey(): Promise<{ apiKey: string | null }> {
    const settings = await this.readForCurrentUser((userId, signal) =>
      this.deps.storage.user.getUserSettingsForSettingsRoute(userId, {
        signal,
      }),
    );
    return { apiKey: settings?.mcpServer.config.apiKey || null };
  }
  async getSensitiveSettingHints(): Promise<SensitiveSettingHints> {
    const settings = await this.readForCurrentUser((userId, signal) =>
      this.deps.storage.user.getUserSettingsForSettingsRoute(userId, {
        signal,
      }),
    );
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
    await runCacheRead(this.publishSettings(user.uid, sanitizedSettings));
    return sanitizedSettings;
  }
  private publishSettings(userId: string, settings: UserSettings) {
    return Effect.gen({ self: this }, function* () {
      const update = this.deps.updateCachedCurrentUserSettings;
      if (update) yield* cacheRead(() => update({ userId, settings }));
      const currentUser = yield* cacheRead(() =>
        this.deps.services.auth.getCurrentUser(),
      );
      if (currentUser?.uid === userId) {
        this.events.emitDetached({ type: "settingsChanged", userId, settings });
      }
    });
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
    await runCacheRead(this.publishSettings(options.userId, mergedSettings));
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
  fetchOpenRouterModels(
    modelIds?: string[],
    options?: {
      requireTools?: boolean;
    },
  ): Promise<OpenRouterModelSummary[]> {
    return this.withRpcReadSignal((signal) =>
      this.plugins.openRouterModels.listModels(modelIds, options, signal),
    );
  }
  async refreshOpenRouterModels(): Promise<void> {
    await this.plugins.openRouterModels.refresh();
  }
  async setLocalSetting(key: string, value: unknown): Promise<void> {
    await this.deps.localSettingsStorage.set(key, value);
  }
  async getLocalSetting(key: string): Promise<unknown> {
    return this.deps.localSettingsStorage.get(key);
  }
  /** An accepted key is stored also when its caller goes away. */
  generateMcpApiKey(options?: { expectedUserId: string }): Promise<{
    apiKey: string;
  }> {
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        const user = yield* cacheRead(() =>
          this.deps.services.auth.getCurrentUser(),
        );
        if (!user) return yield* Effect.fail(new Error("No current user"));
        if (options && options.expectedUserId !== user.uid) {
          return yield* Effect.fail(
            new Error("The account changed before the new MCP API key."),
          );
        }
        const apiKey = generateUUID();
        const settings =
          (yield* cacheRead(() => this.getSettingsForSettingsRoute())) ??
          SETTINGS_CONFIG;
        yield* cacheRead(() =>
          this.updateSettingsForSettingsRoute({
            ...settings,
            mcpServer: {
              ...settings.mcpServer,
              config: { ...settings.mcpServer.config, apiKey },
            },
          }),
        );
        return { apiKey };
      }),
    );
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
