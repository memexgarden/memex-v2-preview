import type {
  AiProviderConnectionSummary,
  AiRuntimeConnection,
} from "@app/common/features/ai-runtime";
import { isOpenRouterKeyStatusConnection } from "@app/common/features/users/settings-storage";
import type { UserSettings } from "@app/common/features/users/types";

/** The runtime connections of the settings, without the OpenRouter key status entry. */
export function getAiRuntimeConnectionSummaries(
  settings: UserSettings | undefined,
): AiProviderConnectionSummary[] {
  return (
    settings?.aiChat.config.aiProviderConnections.filter(
      (connection) => !isOpenRouterKeyStatusConnection(connection),
    ) ?? []
  );
}

export function applyAiProviderConnectionSummaries(
  settings: UserSettings,
  connections: AiProviderConnectionSummary[],
): UserSettings {
  return {
    ...settings,
    aiChat: {
      ...settings.aiChat,
      config: {
        ...settings.aiChat.config,
        aiProviderConnections: [
          ...connections,
          ...settings.aiChat.config.aiProviderConnections.filter((connection) =>
            isOpenRouterKeyStatusConnection(connection),
          ),
        ],
      },
    },
  };
}

function summarizeAiProviderConnection(
  connection: AiRuntimeConnection,
): AiProviderConnectionSummary {
  return {
    id: connection.id,
    provider: connection.provider,
    authMode: connection.authMode,
    status: connection.status,
  };
}

/** Replaces the summary of the connection, or puts a new one first. */
export function upsertAiProviderConnectionSummary(
  currentConnections: AiProviderConnectionSummary[],
  connection: AiRuntimeConnection,
): AiProviderConnectionSummary[] {
  const summary = summarizeAiProviderConnection(connection);
  const existingIndex = currentConnections.findIndex(
    (existing) => existing.id === connection.id,
  );
  const nextConnections = [...currentConnections];
  if (existingIndex === -1) {
    nextConnections.unshift(summary);
  } else {
    nextConnections[existingIndex] = summary;
  }
  return nextConnections;
}

export function haveAiProviderConnectionSummariesChanged(
  currentConnections: AiProviderConnectionSummary[],
  connections: AiProviderConnectionSummary[],
): boolean {
  return (
    currentConnections.length !== connections.length ||
    currentConnections.some((current, index) => {
      const next = connections[index];
      return (
        !next ||
        current.id !== next.id ||
        current.provider !== next.provider ||
        current.authMode !== next.authMode ||
        current.status !== next.status
      );
    })
  );
}
