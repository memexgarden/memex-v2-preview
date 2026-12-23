import {
  isOpenRouterKeyStatusConnection,
  sanitizeUserSettingsForProfileCache,
} from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { UserSettings } from "@app/common/features/users/types";
import {
  applyAiProviderConnectionSummaries,
  getAiRuntimeConnectionSummaries,
} from "./ai-provider-connection-summaries";
import { backfillSettings } from "./settings-backfill";

/**
 * Builds the settings from a settingsChanged event. When the event has no
 * runtime connections, the current connections stay.
 */
export function getSettingsFromChangedEvent(
  eventSettings: UserSettings,
  currentSettings: UserSettings | undefined,
): { backfilledSettings: UserSettings; settings: UserSettings } {
  const incomingRuntimeConnections =
    eventSettings.aiChat.config.aiProviderConnections.filter(
      (connection) => !isOpenRouterKeyStatusConnection(connection),
    );
  const backfilledSettings = backfillSettings(eventSettings);
  const currentRuntimeConnections =
    getAiRuntimeConnectionSummaries(currentSettings);
  const settings = applyAiProviderConnectionSummaries(
    backfilledSettings,
    incomingRuntimeConnections.length > 0
      ? incomingRuntimeConnections
      : currentRuntimeConnections,
  );
  return { backfilledSettings, settings };
}

/**
 * Builds the settings from the user profile, or from fetched settings when
 * the caller gives them. Fetched settings bring their own runtime
 * connections. Profile settings keep the current connections when there
 * are some.
 */
export function getSettingsFromUserProfile({
  user,
  fetchedSettings,
  currentSettings,
}: {
  user: { settings?: UserSettings | null } | null;
  fetchedSettings?: UserSettings | null;
  currentSettings: UserSettings | undefined;
}): UserSettings {
  const storedSettings =
    fetchedSettings !== undefined ? fetchedSettings : user?.settings;
  const storedRuntimeConnections =
    storedSettings?.aiChat.config.aiProviderConnections.filter(
      (connection) => !isOpenRouterKeyStatusConnection(connection),
    ) ?? [];
  const sanitizedStoredSettings = storedSettings
    ? sanitizeUserSettingsForProfileCache(storedSettings)
    : storedSettings;
  const nextSettings = user
    ? backfillSettings(sanitizedStoredSettings)
    : backfillSettings(undefined);
  const currentRuntimeConnections =
    getAiRuntimeConnectionSummaries(currentSettings);
  return !user
    ? nextSettings
    : applyAiProviderConnectionSummaries(
        nextSettings,
        fetchedSettings !== undefined
          ? storedRuntimeConnections
          : currentRuntimeConnections.length > 0
            ? currentRuntimeConnections
            : storedRuntimeConnections,
      );
}
