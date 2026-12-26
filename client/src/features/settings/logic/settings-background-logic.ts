import { Effect } from "effect";
import { loadFreshSettings } from "../utils/load-fresh-settings";
import type { SettingsSave } from "@/features/core/utils/latest-settings-save";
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
  ExpectedAccount,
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
import { joinRemoteSettings } from "../utils/joined-settings";
import { readBackSettings } from "../utils/persisted-settings";
import {
  AccountWriteQueue,
  requireAccount,
} from "../utils/account-write-queue";
import {
  AccountChangedError,
  readAccountAccessToken,
} from "@/features/core/utils/require-current-account";
import type { CloudFunctionMap } from "@app/common/features/cloud-functions/services/types";
import { summarizeRuntimeConnections } from "../utils/ai-provider-connection-summaries";
import { OpenRouterModelCatalogPlugin } from "./open-router-model-catalog-plugin";
export interface Deps extends BackgroundModuleDeps {
  localSettingsStorage: SettingsLocalStorage;
  extensionManagement: ExtensionManagementServiceInterface;
  getCachedCurrentUser?: () => Promise<UserDoc | null>;
  updateCachedCurrentUserSettings?: (params: {
    userId: string;
    settings: UserSettings;
    isSave: boolean;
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
  private latestSave: SettingsSave | undefined;
  private readonly openRouterKeyWrites = new AccountWriteQueue(
    this.deps.services.auth,
  );
  private readonly xCredentialWrites = new AccountWriteQueue(
    this.deps.services.auth,
  );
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
        getLatestSave: () => this.latestSave,
        publish: (settings) => this.publishSettings({ userId, settings }),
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

  private runtimeConnectionSummaries(): Effect.Effect<
    AiProviderConnectionSummary[],
    unknown
  > {
    return cacheRead(async () => {
      const { aiRuntime } = this.deps.services;
      if (!aiRuntime) {
        throw new Error("Provider runtime service is not configured");
      }
      return summarizeRuntimeConnections(await aiRuntime.listConnections());
    });
  }
  /** Reads for the signed-in user. The caller or a cleanup can stop it. */
  private readForCurrentUser<A>(
    read: (userId: string) => Effect.Effect<A, unknown>,
  ): Promise<A> {
    return this.withRpcReadSignal((signal) =>
      runCacheRead(
        Effect.gen({ self: this }, function* () {
          const user = yield* cacheRead(() =>
            this.deps.services.auth.getCurrentUser(),
          );
          if (!user) return yield* Effect.fail(new Error("No current user"));
          return yield* read(user.uid);
        }),
        signal,
      ),
    );
  }

  getSettingsForSettingsRoute(): Promise<UserSettings | null> {
    return this.readForCurrentUser((userId) => this.readRouteSettings(userId));
  }
  private readRouteSettings(
    userId: string,
  ): Effect.Effect<UserSettings | null, unknown> {
    return cacheRead((signal) =>
      this.deps.storage.user.getCurrentUserSettings(userId, { signal }),
    ).pipe(
      Effect.map((settings) =>
        settings ? sanitizeOpenRouterApiKeyForClientSettings(settings) : null,
      ),
    );
  }
  /** With the secrets, for this module only. */
  private readStoredSettings(userId: string) {
    return cacheRead((signal) =>
      this.deps.storage.user.getUserSettingsForSettingsRoute(userId, {
        signal,
      }),
    );
  }
  async getMcpApiKey(): Promise<{ apiKey: string | null }> {
    const settings = await this.readForCurrentUser((userId) =>
      this.readStoredSettings(userId),
    );
    return { apiKey: settings?.mcpServer.config.apiKey || null };
  }
  async getSensitiveSettingHints(): Promise<SensitiveSettingHints> {
    const settings = await this.readForCurrentUser((userId) =>
      this.readStoredSettings(userId),
    );
    return {
      mcpApiKey: maskOpenRouterApiKey(settings?.mcpServer.config.apiKey ?? ""),
    };
  }
  /**
   * Stores the settings for the account that the caller shows. A blank secret
   * keeps the stored one.
   */
  private persistSettings({
    settings,
    expectedUserId,
    verifyReadback,
  }: {
    settings: UserSettings;
    expectedUserId?: string;
    verifyReadback?: boolean;
  }): Effect.Effect<UserSettings, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { auth } = this.deps.services;
      const { user } = this.deps.storage;
      const userId = yield* requireAccount(auth, expectedUserId);
      yield* user.setUserSettings(userId, settings, {
        preserveSensitiveSettings: true,
      });
      const stored = yield* this.readStoredSettings(userId);
      const cachedUser = yield* this.cachedUser();
      const saved = yield* Effect.try({
        try: () =>
          readBackSettings({
            stored,
            requestedSettings: settings,
            cachedSettings:
              cachedUser?.id === userId ? cachedUser.settings : undefined,
            verifyReadback,
          }),
        catch: (error) => error,
      });
      yield* this.publishSave({ userId, settings: saved });
      return saved;
    });
  }
  private publishSave(save: SettingsSave) {
    this.latestSave = save;
    return this.publishSettings(save, true);
  }
  private publishSettings({ userId, settings }: SettingsSave, isSave = false) {
    return Effect.gen({ self: this }, function* () {
      const update = this.deps.updateCachedCurrentUserSettings;
      if (update) yield* cacheRead(() => update({ userId, settings, isSave }));
      const currentUser = yield* cacheRead(() =>
        this.deps.services.auth.getCurrentUser(),
      );
      if (currentUser?.uid === userId) {
        this.events.emitDetached({ type: "settingsChanged", userId, settings });
      }
    });
  }
  updateSettings(
    settings: UserSettings,
    options?: ExpectedAccount,
  ): Promise<UserSettings> {
    return runCacheRead(this.persistSettings({ settings, ...options }));
  }
  /** The order goes into the settings of the account that moved the buttons. */
  updateActionRibbonOrder(
    order: ActionRibbonItemId[],
    options?: ExpectedAccount,
  ): Promise<UserSettings> {
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        const userId = yield* requireAccount(
          this.deps.services.auth,
          options?.expectedUserId,
        );
        const settings = yield* cacheRead(() =>
          this.sharedRefresh(userId, false),
        );
        return yield* this.persistSettings({
          settings: setActionRibbonOrder(settings, order),
          expectedUserId: userId,
        });
      }),
    );
  }
  updateSettingsForSettingsRoute(
    settings: UserSettings,
    options?: ExpectedAccount,
  ): Promise<UserSettings> {
    return runCacheRead(
      this.persistSettings({ settings, verifyReadback: true, ...options }),
    );
  }
  saveOpenRouterApiKey(
    openRouterApiKey: string,
    options?: ExpectedAccount,
  ): Promise<UserSettings> {
    return this.changeOpenRouterKey(
      { action: "save", openRouterApiKey },
      options,
    );
  }
  removeOpenRouterApiKey(options?: ExpectedAccount): Promise<UserSettings> {
    return this.changeOpenRouterKey({ action: "remove" }, options);
  }
  private changeOpenRouterKey(
    input: CloudFunctionMap["manage-openrouter-key"]["input"],
    options?: ExpectedAccount,
  ): Promise<UserSettings> {
    return this.openRouterKeyWrites.run(
      ({ userId, accessToken }) =>
        Effect.gen({ self: this }, function* () {
          const { settings } = yield* cacheRead(() =>
            this.deps.services.cloudFunctions.callFunction(
              "manage-openrouter-key",
              input,
              { accessToken },
            ),
          );
          // The server creates or updates the chat connection with the key.
          const runtimeConnections = yield* this.runtimeConnectionSummaries();
          const [cachedUser, currentUser] = yield* Effect.all([
            this.cachedUser(),
            cacheRead(() => this.deps.services.auth.getCurrentUser()),
          ]);
          const merged = yield* Effect.try({
            try: () =>
              joinRemoteSettings({
                settings,
                cachedSettings:
                  cachedUser?.id === userId ? cachedUser.settings : undefined,
                // The list belongs to the account that is signed in now.
                runtimeConnections:
                  currentUser?.uid === userId ? runtimeConnections : undefined,
              }),
            catch: (error) => error,
          });
          yield* this.publishSave({ userId, settings: merged });
          return merged;
        }),
      options?.expectedUserId,
    );
  }
  /** Each action, also a read, uses the account that asked for it. */
  manageXSync(
    input: ManageXSyncInput,
    options?: ExpectedAccount,
  ): Promise<ManageXSyncOutput> {
    const { auth, cloudFunctions } = this.deps.services;
    return runCacheRead(
      Effect.gen(function* () {
        const userId = yield* requireAccount(auth, options?.expectedUserId);
        const accessToken = yield* readAccountAccessToken(auth, userId);
        return yield* cacheRead(() =>
          cloudFunctions.callFunction("manage-x-sync", input, { accessToken }),
        );
      }),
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
  saveXDeveloperCredentials(
    credentials: XDeveloperCredentialInput,
    options?: ExpectedAccount,
  ): Promise<XDeveloperCredentialStatus> {
    return this.changeXCredentials({ action: "save", credentials }, options);
  }
  removeXDeveloperCredentials(
    options?: ExpectedAccount,
  ): Promise<XDeveloperCredentialStatus> {
    return this.changeXCredentials({ action: "remove" }, options);
  }
  private changeXCredentials(
    input: CloudFunctionMap["manage-x-developer-credentials"]["input"],
    options?: ExpectedAccount,
  ): Promise<XDeveloperCredentialStatus> {
    return this.xCredentialWrites.run(
      ({ accessToken }) =>
        cacheRead(() =>
          this.deps.services.cloudFunctions.callFunction(
            "manage-x-developer-credentials",
            input,
            { accessToken },
          ),
        ).pipe(Effect.map(({ credential }) => credential)),
      options?.expectedUserId,
    );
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
  generateMcpApiKey(options?: ExpectedAccount): Promise<{ apiKey: string }> {
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        const userId = yield* requireAccount(
          this.deps.services.auth,
          options?.expectedUserId,
        );
        const apiKey = generateUUID();
        const settings =
          (yield* this.readRouteSettings(userId)) ?? SETTINGS_CONFIG;
        yield* this.persistSettings({
          settings: {
            ...settings,
            mcpServer: {
              ...settings.mcpServer,
              config: { ...settings.mcpServer.config, apiKey },
            },
          },
          expectedUserId: userId,
          verifyReadback: true,
        });
        return { apiKey };
      }),
    );
  }
  markMobileAppSeen(options?: ExpectedAccount): Promise<void> {
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        const user = yield* cacheRead(() =>
          this.deps.services.auth.getCurrentUser(),
        );
        if (!user) return;
        const { expectedUserId = user.uid } = options ?? {};
        if (user.uid !== expectedUserId)
          return yield* Effect.fail(new AccountChangedError());
        const settings = yield* this.readRouteSettings(user.uid);
        if (!settings || settings.mobileApp.config.lastSeenAt != null) return;
        yield* this.persistSettings({
          settings: {
            ...settings,
            mobileApp: {
              ...settings.mobileApp,
              config: { lastSeenAt: new Date().toISOString() },
            },
          },
          expectedUserId: user.uid,
          verifyReadback: true,
        });
      }),
    );
  }
  uninstallSelf(): Promise<void> {
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        // Must run before the worker yields: Chrome drops the user gesture this
        // dialog requires. A refused or cancelled dialog must not reach the
        // event below, which unmounts Memex from every open tab.
        yield* cacheRead(() =>
          this.deps.extensionManagement.uninstallSelf({
            showConfirmDialog: true,
          }),
        );
        yield* cacheRead(() => this.events.emit({ type: "uninstall" }));
      }),
    );
  }
}
