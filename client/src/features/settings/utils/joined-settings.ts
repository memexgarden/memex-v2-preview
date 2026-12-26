import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import { isOpenRouterKeyStatusConnection } from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { UserSettings } from "@app/common/features/users/types";
import {
  applyAiProviderConnectionSummaries,
  getAiRuntimeConnectionSummaries,
} from "./ai-provider-connection-summaries";

/**
 * Adds the values that the stored settings do not hold to settings after a
 * save. A save does not change the AI provider connections, and the cached ones
 * can be newer than those from the start of the save.
 */
export function joinSavedSettings({
  savedSettings,
  requestedSettings,
  cachedSettings,
}: {
  savedSettings: UserSettings;
  requestedSettings: UserSettings;
  cachedSettings: UserSettings | undefined;
}): UserSettings {
  const settings = applyAiProviderConnectionSummaries(
    savedSettings,
    getAiRuntimeConnectionSummaries(cachedSettings ?? requestedSettings),
  );
  return {
    ...settings,
    mcpConnected:
      requestedSettings.mcpConnected ?? cachedSettings?.mcpConnected,
    aiChat: {
      ...settings.aiChat,
      config: {
        ...settings.aiChat.config,
        // The stored settings read does not join catalog details.
        selectedModelDetails:
          requestedSettings.aiChat.config.selectedModelDetails,
      },
    },
  };
}

/** Adds the runtime connections and the cached joined values to a server response. */
export function joinRemoteSettings({
  settings,
  cachedSettings,
  runtimeConnections,
}: {
  settings: UserSettings;
  cachedSettings: UserSettings | undefined;
  runtimeConnections: AiProviderConnectionSummary[] | undefined;
}): UserSettings {
  const responseRuntimeConnections =
    runtimeConnections ?? getAiRuntimeConnectionSummaries(settings);
  const cachedRuntimeConnections =
    getAiRuntimeConnectionSummaries(cachedSettings);
  return {
    ...settings,
    mcpConnected: settings.mcpConnected ?? cachedSettings?.mcpConnected,
    aiChat: {
      ...settings.aiChat,
      config: {
        ...settings.aiChat.config,
        // Only the settings reads join shortlist details; keep the
        // last joined ones when a response comes from elsewhere.
        selectedModelDetails:
          settings.aiChat.config.selectedModelDetails ??
          cachedSettings?.aiChat.config.selectedModelDetails,
        aiProviderConnections: [
          ...(runtimeConnections !== undefined ||
          responseRuntimeConnections.length > 0
            ? responseRuntimeConnections
            : cachedRuntimeConnections),
          ...settings.aiChat.config.aiProviderConnections.filter((connection) =>
            isOpenRouterKeyStatusConnection(connection),
          ),
        ],
      },
    },
  };
}
