import type { AiProviderConnectionSummary } from "@app/common/features/ai-runtime/types";
import type { OpenRouterCredentialStatus } from "@app/common/features/entitlements/types";
import { getStoredSettingsRecord } from "./stored-settings-record";
import type {
  AIChatConfig,
  UserSettings,
} from "@app/common/features/users/types";

export function maskOpenRouterApiKey(apiKey: string): string | null {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return null;
  }

  const openRouterPrefix = "sk-or-v1-";
  if (trimmed.startsWith(openRouterPrefix)) {
    return `${openRouterPrefix}${trimmed.slice(
      openRouterPrefix.length,
      openRouterPrefix.length + 5,
    )}${"*".repeat(11)}`;
  }

  return `${trimmed.slice(0, 11)}${"*".repeat(11)}`;
}

/** Settings entry that mirrors the saved OpenRouter key, not a runtime connection. */
const OPENROUTER_KEY_STATUS_CONNECTION_ID = "openrouter";

export function isOpenRouterKeyStatusConnection(connection: {
  id: string;
}): boolean {
  return connection.id === OPENROUTER_KEY_STATUS_CONNECTION_ID;
}

export function buildOpenRouterKeyStatusConnection(
  status: AIChatConfig["openRouterApiKeyStatus"],
): AiProviderConnectionSummary | null {
  if (!status) {
    return null;
  }
  return {
    id: OPENROUTER_KEY_STATUS_CONNECTION_ID,
    provider: "openrouter",
    authMode: "api_key",
    status: status.valid
      ? "connected"
      : status.invalidatedAt || status.errorMessage
        ? "invalid"
        : "pending",
  };
}

export function applyOpenRouterCredentialStatusToSettings(
  settings: UserSettings,
  credential: OpenRouterCredentialStatus,
): UserSettings {
  const toTimestamp = (value: string | null): number | undefined => {
    if (!value) {
      return undefined;
    }

    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : undefined;
  };

  const validatedAt = toTimestamp(credential.validatedAt);
  const invalidatedAt = toTimestamp(credential.invalidatedAt);
  const openRouterApiKeyStatus: AIChatConfig["openRouterApiKeyStatus"] =
    credential.configured
      ? {
          valid: credential.valid,
          maskedKey: credential.keyHint,
          ...(validatedAt != null ? { validatedAt } : {}),
          ...(invalidatedAt != null ? { invalidatedAt } : {}),
          ...(credential.errorMessage
            ? { errorMessage: credential.errorMessage }
            : {}),
        }
      : null;
  const aiProviderConnections =
    settings.aiChat.config.aiProviderConnections.filter(
      (connection) => !isOpenRouterKeyStatusConnection(connection),
    );
  const openRouterKeyStatusConnection = buildOpenRouterKeyStatusConnection(
    openRouterApiKeyStatus,
  );
  if (openRouterKeyStatusConnection) {
    aiProviderConnections.push(openRouterKeyStatusConnection);
  }

  return {
    ...settings,
    aiChat: {
      ...settings.aiChat,
      config: {
        ...settings.aiChat.config,
        aiProviderConnections,
        openRouterApiKeyStatus,
      },
    },
  };
}

export function normalizeOpenRouterApiKeyStatus(
  value: unknown,
  openRouterApiKey: string,
): AIChatConfig["openRouterApiKeyStatus"] {
  const record = getStoredSettingsRecord(value);
  if (record && typeof record.valid === "boolean") {
    const maskedKey =
      typeof record.maskedKey === "string" && record.maskedKey.trim().length > 0
        ? record.maskedKey
        : null;
    return {
      valid: record.valid,
      maskedKey,
      ...(typeof record.validatedAt === "number" &&
      Number.isFinite(record.validatedAt)
        ? { validatedAt: record.validatedAt }
        : {}),
      ...(typeof record.invalidatedAt === "number" &&
      Number.isFinite(record.invalidatedAt)
        ? { invalidatedAt: record.invalidatedAt }
        : {}),
      ...(typeof record.errorMessage === "string" &&
      record.errorMessage.trim().length > 0
        ? { errorMessage: record.errorMessage }
        : {}),
    };
  }

  const maskedKey = maskOpenRouterApiKey(openRouterApiKey);
  return maskedKey ? { valid: true, maskedKey } : null;
}
