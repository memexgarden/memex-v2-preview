import { Effect } from "effect";
import { vi } from "vitest";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";
import { SettingsLocalStorage } from "../storage/settings-local-storage";
import {
  SettingsBackgroundLogic,
  type Deps,
} from "./settings-background-logic";
import type { SettingsBackgroundEvent } from "./types";

export const USER_ID = "user-1";

/** The settings entry that mirrors the saved OpenRouter key. */
export const KEY_STATUS_CONNECTION: AiProviderConnectionSummary = {
  id: "openrouter",
  provider: "openrouter",
  authMode: "api_key",
  status: "connected",
};

export function runtimeConnection(
  id: string,
  overrides: Partial<AiProviderConnectionSummary> = {},
): AiProviderConnectionSummary {
  return {
    id,
    provider: "codex",
    authMode: "oauth",
    status: "connected",
    ...overrides,
  } as AiProviderConnectionSummary;
}

export function settingsWith(
  overrides: {
    aiChat?: Partial<UserSettings["aiChat"]["config"]>;
    mcpApiKey?: string;
    mcpConnected?: UserSettings["mcpConnected"];
    hideScrollbars?: boolean;
  } = {},
): UserSettings {
  const settings = structuredClone(SETTINGS_CONFIG);
  Object.assign(settings.aiChat.config, overrides.aiChat);
  settings.mcpServer.config.apiKey =
    overrides.mcpApiKey ?? settings.mcpServer.config.apiKey;
  settings.hideScrollbars.config.enabled = overrides.hideScrollbars ?? false;
  if (overrides.mcpConnected) settings.mcpConnected = overrides.mcpConnected;
  return settings;
}

export function model(id: string): OpenRouterModelSummary {
  return {
    id,
    name: id,
    inputPricePerMillion: 1,
    outputPricePerMillion: 2,
  };
}

export function setupSettingsBackgroundLogic(
  options: {
    /** Settings in the account row. */
    stored?: UserSettings;
    /** Settings that the settings Cloud Function returns. */
    remote?: UserSettings;
    cached?: { id: string; settings: UserSettings } | null;
    connections?: AiProviderConnectionSummary[];
    models?: OpenRouterModelSummary[];
  } = {},
) {
  const session = { userId: USER_ID as string | null };
  const account = { settings: options.stored ?? settingsWith() };
  const remote = { settings: options.remote ?? settingsWith() };
  const calls: string[] = [];
  const callFunction = vi.fn(async (name: string, input: object) => {
    calls.push(`function ${name} ${JSON.stringify(input)}`);
    if (name === "refresh-openrouter-models") return { refreshed: false };
    return { settings: remote.settings, credential: { state: "saved" } };
  });
  const listConnections = vi.fn(async () => options.connections ?? []);
  const setUserSettings = vi.fn(
    (
      _userId: string,
      settings: UserSettings,
      _options: { preserveSensitiveSettings: boolean },
    ) =>
      Effect.sync(() => {
        account.settings = settings;
        return true;
      }),
  );
  const listModels = vi.fn(
    async (params?: { modelIds?: string[]; requireTools?: boolean }) =>
      (options.models ?? []).filter(
        ({ id }) => !params?.modelIds || params.modelIds.includes(id),
      ),
  );
  const captureError = vi.fn();
  const updateCachedSettings = vi.fn(
    async (_params: { userId: string; settings: UserSettings }) => undefined,
  );
  const uninstallSelf = vi.fn(async () => {
    calls.push("uninstall dialog");
  });
  const localValues: Record<string, unknown> = {};
  const readLocalStorage = vi.fn(async (key: string) => ({
    [key]: localValues[key],
  }));
  const removeItem = vi.fn();
  const deps = {
    services: {
      auth: {
        getCurrentUser: async () =>
          session.userId ? { uid: session.userId } : null,
        getCurrentSession: async (account?: { userId: string }) =>
          session.userId && (!account || account.userId === session.userId)
            ? { accessToken: `token of ${session.userId}` }
            : null,
      },
      cloudFunctions: { callFunction },
      aiRuntime: { listConnections },
      errorHandling: { captureError },
    },
    storage: {
      user: {
        getCurrentUserSettings: async () => account.settings,
        getUserSettingsForSettingsRoute: async () => account.settings,
        setUserSettings,
      },
      aiModelCatalog: {
        listAvailableOpenRouterModels: (
          ...args: Parameters<typeof listModels>
        ) =>
          Effect.tryPromise({
            try: () => listModels(...args),
            catch: (error) => error,
          }),
      },
    },
    localSettingsStorage: new SettingsLocalStorage({
      storage: {
        get: readLocalStorage,
        set: async (values: Record<string, unknown>) => {
          Object.assign(localValues, values);
        },
      } as never,
      originLocalStorage: { removeItem } as never,
    }),
    extensionManagement: { uninstallSelf },
    getCachedCurrentUser: async () => options.cached ?? null,
    updateCachedCurrentUserSettings: updateCachedSettings,
  } as unknown as Deps;

  const logic = new SettingsBackgroundLogic(deps);
  const emitted: SettingsBackgroundEvent[] = [];
  logic.events.listen((event) => {
    emitted.push(event);
    if (event.type === "uninstall") calls.push("uninstall event");
  });

  return {
    logic,
    session,
    account,
    remote,
    calls,
    emitted,
    callFunction,
    listConnections,
    setUserSettings,
    listModels,
    captureError,
    updateCachedSettings,
    uninstallSelf,
    readLocalStorage,
    removeItem,
  };
}
