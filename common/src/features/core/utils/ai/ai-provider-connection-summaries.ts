import {
  AI_RUNTIME_PROVIDERS,
  type AiProviderConnectionSummary,
  type AiRuntimeModel,
  type AiRuntimeProvider,
} from "@app/common/features/ai-runtime/types";
import { getStoredSettingsRecord } from "../settings/stored-settings-record";

export function normalizeAiRuntimeProvider(
  value: unknown,
): AiRuntimeProvider | null {
  return typeof value === "string" &&
    (AI_RUNTIME_PROVIDERS as readonly string[]).includes(value)
    ? (value as AiRuntimeProvider)
    : null;
}

export function normalizeAiProviderConnectionSummaries(
  value: unknown,
): AiProviderConnectionSummary[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const summaries: AiProviderConnectionSummary[] = [];
  for (const entry of value) {
    const record = getStoredSettingsRecord(entry);
    const provider =
      record?.provider === "openrouter"
        ? "openrouter"
        : normalizeAiRuntimeProvider(record?.provider);
    const authMode =
      record?.authMode === "subscription" || record?.authMode === "api_key"
        ? record.authMode
        : null;
    const status =
      record?.status === "pending" ||
      record?.status === "connected" ||
      record?.status === "reauthentication_required" ||
      record?.status === "invalid" ||
      record?.status === "revoked"
        ? record.status
        : null;

    if (
      typeof record?.id !== "string" ||
      record.id.trim().length === 0 ||
      !provider ||
      !authMode ||
      !status
    ) {
      continue;
    }

    summaries.push({
      id: record.id,
      provider,
      authMode,
      status,
    });
  }

  return summaries;
}

export function normalizeAiRuntimeModel(
  value: unknown,
  provider: AiRuntimeProvider,
): AiRuntimeModel | null {
  const record = getStoredSettingsRecord(value);
  if (!record) return null;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (!id || !name || record.provider !== provider) return null;

  return {
    id,
    name,
    provider,
    isDefault: record.isDefault === true,
    ...(record.usesProviderAccountDefault === true
      ? { usesProviderAccountDefault: true }
      : {}),
    ...(typeof record.contextWindowTokens === "number" &&
    Number.isFinite(record.contextWindowTokens) &&
    record.contextWindowTokens > 0
      ? { contextWindowTokens: record.contextWindowTokens }
      : {}),
    ...(typeof record.supportsThinking === "boolean"
      ? { supportsThinking: record.supportsThinking }
      : {}),
  };
}
