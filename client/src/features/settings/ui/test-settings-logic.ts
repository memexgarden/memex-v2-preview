import { vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";
import { serializeUserSettingsForStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { AdminUpdateService } from "@/features/self-hosting/services/admin-update-service";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { SettingsLogic } from "./logic";
import type { SettingsLogicProps } from "./logic-types";

export function defaultSettings(): UserSettings {
  return structuredClone(SETTINGS_CONFIG);
}

export function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function connection(
  id: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    provider: "codex",
    authMode: "subscription",
    status: "connected",
    credential: { id: `credential-${id}` },
    ...overrides,
  };
}

/** A user doc as the profile writes return it. */
export function savedUser(overrides: Record<string, unknown> = {}) {
  return {
    id: "user-1",
    name: "Saved Name",
    bio: "Saved bio",
    memexHandle: "saved",
    twitterHandle: "",
    socialLinks: { other: [] },
    ...overrides,
  };
}

export function createSettingsLogic(
  options: {
    inputs?: Partial<SettingsLogicProps>;
    routeSettings?: UserSettings | null;
    user?: Record<string, unknown> | null;
  } = {},
) {
  const runtimeConfig = createAppRuntimeConfig();
  const routeSettings =
    options.routeSettings === undefined
      ? defaultSettings()
      : options.routeSettings;
  const globalLogic = {
    state: {
      user:
        options.user === undefined
          ? { id: "user-1", entitlements: { currentPlanId: null } }
          : options.user,
    },
    plugins: {
      settings: {
        state: { settings: defaultSettings() as UserSettings | undefined },
        getSettingsOf: (): UserSettings | undefined =>
          globalLogic.plugins.settings.state.settings,
        refreshDeferredSettings: vi.fn(async () => undefined),
      },
    },
    subscribe: vi.fn(() => () => undefined),
    refreshEntitlementsOnce: vi.fn(async () => undefined),
    setCurrentUser: vi.fn(),
    cachePublicUserProfile: vi.fn(),
    getCurrentUser: vi.fn(async () => undefined),
    clearPublicUserProfileCache: vi.fn(),
    requestUpgradeFlow: vi.fn(async () => undefined),
  };
  const bgModules = {
    settings: {
      getSettingsForSettingsRoute: vi.fn(async () =>
        routeSettings ? serializeUserSettingsForStorage(routeSettings) : null,
      ),
      getSensitiveSettingHints: vi.fn(async () => ({ mcpApiKey: "...abcd" })),
      updateSettingsForSettingsRoute: vi.fn(
        async (settings: UserSettings) => settings,
      ),
      updateSettings: vi.fn(async (settings: UserSettings) => settings),
      refreshSettings: vi.fn(async () => defaultSettings()),
      saveOpenRouterApiKey: vi.fn(async () => defaultSettings()),
      removeOpenRouterApiKey: vi.fn(async () => defaultSettings()),
      getXDeveloperCredentialStatus: vi.fn(async () => ({ configured: false })),
      saveXDeveloperCredentials: vi.fn(async () => ({ configured: true })),
      removeXDeveloperCredentials: vi.fn(async () => ({ configured: false })),
      manageXSync: vi.fn(async (_input: unknown) => ({
        status: { connected: false },
      })),
      generateMcpApiKey: vi.fn(async () => ({ apiKey: "mcp-new-key" })),
      uninstallSelf: vi.fn(async () => undefined),
      clearLocalAuthToken: vi.fn(async () => undefined),
    },
    aiExecutions: {
      getTaskPreference: vi.fn(async (taskKind: string) => ({
        taskKind,
        connectionId: null,
        modelId: null,
        betaEnabled: true,
      })) as ReturnType<typeof vi.fn>,
      listConnections: vi.fn(async () => [] as unknown[]),
      listConnectionModels: vi.fn(async (_id: string) => [] as unknown[]),
      refreshConnectionModels: vi.fn(async (_id: string) => [] as unknown[]),
      deleteConnection: vi.fn(async () => undefined),
      validateConnection: vi.fn(async () => undefined),
      updateTaskPreference: vi.fn(
        async (taskKind: string, input: Record<string, unknown>) => ({
          taskKind,
          ...input,
        }),
      ),
    },
    auth: {
      getCurrentAuthUser: vi.fn(async () =>
        globalLogic.state.user ? { uid: globalLogic.state.user.id } : null,
      ),
      refreshIdToken: vi.fn(async () => ({
        accessToken: "access-token",
      })) as ReturnType<typeof vi.fn>,
      loginWithToken: vi.fn(async () => undefined),
      consumeXSyncConnectProviderToken: vi.fn(
        async (_params: { userId: string }) => null,
      ) as ReturnType<typeof vi.fn>,
      startXSyncConnect: vi.fn(
        async (_params: { userId: string }) => "connect-1",
      ),
      linkOAuthIdentity: vi.fn(async () => undefined),
      deleteAccount: vi.fn(async () => undefined),
    },
    userProfile: {
      fetchCurrentPublicProfile: vi.fn(async () => null) as ReturnType<
        typeof vi.fn
      >,
      checkMemexHandleAvailability: vi.fn(async () => true),
      updateUserProfile: vi.fn(async () => ({ user: savedUser() })),
      uploadUserAvatar: vi.fn(async () => undefined),
      uploadUserBanner: vi.fn(async () => undefined),
      syncXProfile: vi.fn(async () => ({
        profile: { bio: "X bio", twitterHandle: "xhandle" },
        user: null,
      })) as ReturnType<typeof vi.fn>,
      unlinkXProfile: vi.fn(async () => ({ user: null })),
    },
    entitlements: {
      createBillingPortal: vi.fn(async () => ({
        portalUrl: "https://billing.example/portal",
      })),
      restoreIOSPurchase: vi.fn(async () => ({ outcome: "restored" })),
    },
    errorHandling: { events: { emitDetached: vi.fn() } },
    imageSupport: { invalidateImage: vi.fn(async () => undefined) },
  };
  const services = {
    logger: { error: vi.fn(), warn: vi.fn() },
    runtimeConfig,
    kindleImportBridge: {},
    adminUpdate: new AdminUpdateService(),
  };
  const events = new EventEmitter<ExtUIEvent>();
  const userProfileImageService = {
    convertImage: vi.fn(
      async (input: { outputName: string; mimeType: string }) =>
        new File(["converted"], input.outputName, { type: input.mimeType }),
    ),
    readFileAsBase64: vi.fn(async (file: File) => `base64:${file.name}`),
  };
  const uiCapabilities = {
    auth: {
      loadRelayProviderTokens: vi.fn(async () => ({
        consumeOAuthRelayProviderTokenFromWindow: vi.fn(() => ({
          providerToken: "relay-token",
          providerRefreshToken: null,
        })),
      })),
    },
    kindleImport: {
      forceSync: vi.fn(
        async (_params: unknown): Promise<string | undefined> => undefined,
      ),
      startLoginFlow: vi.fn(async (_params: unknown) => undefined),
    },
    entitlements: {
      requestRestorePurchase: vi.fn(async (_params: unknown) => ({
        requestId: "restore-1",
        source: "settings-credits-restore",
        outcome: "restored",
      })),
    },
  };
  const deps = {
    services,
    storage: {},
    bgModules,
    globalLogic,
    initialInputs: {
      events,
      userProfileImageService,
      uiCapabilities,
      ...options.inputs,
    },
  };
  const logic = new SettingsLogic(deps as never);
  return {
    logic,
    deps,
    bgModules,
    globalLogic,
    services,
    events,
    userProfileImageService,
    uiCapabilities,
    runtimeConfig,
  };
}

export type SettingsLogicTest = ReturnType<typeof createSettingsLogic>;
