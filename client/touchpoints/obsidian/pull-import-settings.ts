import {
  DEFAULT_MEMEX_IMPORTS_FOLDER,
  DEFAULT_MEMEX_PLUGIN_FOLDER,
  DEFAULT_PULL_IMPORT_INTERVAL_MINUTES,
  DEFAULT_PULL_IMPORT_RULE_ID,
  DEFAULT_PULL_IMPORT_SETTINGS,
  OBSIDIAN_IMPORT_CONTENT_TYPES,
  type MemexObsidianSettings,
  type ObsidianImportContentType,
  type PullImportRuleSettings,
  type PullImportSettings,
} from "./pull-import-definitions";
import { isRecord, normalizePath, normalizeString } from "./pull-import-values";

const MAX_POLL_INTERVAL_MINUTES = 24 * 60;

export function normalizeMemexObsidianSettings(
  rawSettings: unknown,
): MemexObsidianSettings {
  const rawRecord = isRecord(rawSettings) ? rawSettings : {};
  return {
    pullImport: normalizePullImportSettings(rawRecord.pullImport),
  };
}

function normalizePullImportSettings(rawSettings: unknown): PullImportSettings {
  const rawRecord = isRecord(rawSettings) ? rawSettings : {};
  const pluginFolderPath = normalizeVaultPath(
    rawRecord.pluginFolderPath,
    DEFAULT_MEMEX_PLUGIN_FOLDER,
  );
  const templatesFolderPath = normalizeVaultPath(
    rawRecord.templatesFolderPath,
    `${pluginFolderPath}/Templates`,
  );
  const rules = normalizeRules(rawRecord.rules);

  return {
    enabled:
      typeof rawRecord.enabled === "boolean"
        ? rawRecord.enabled
        : DEFAULT_PULL_IMPORT_SETTINGS.enabled,
    pollIntervalMinutes: normalizePollInterval(rawRecord.pollIntervalMinutes),
    lastFetchedUpdatedAt:
      typeof rawRecord.lastFetchedUpdatedAt === "string" &&
      rawRecord.lastFetchedUpdatedAt.trim().length > 0
        ? rawRecord.lastFetchedUpdatedAt.trim()
        : null,
    pluginFolderPath,
    templatesFolderPath,
    rules,
  };
}

export function createDefaultPullImportRule(
  id = createRuleId(),
): PullImportRuleSettings {
  return {
    id,
    name: "New import rule",
    enabled: true,
    contentTypes: ["web"],
    targetFolderPath: DEFAULT_MEMEX_IMPORTS_FOLDER,
  };
}

function normalizeRules(rawRules: unknown): PullImportRuleSettings[] {
  if (!Array.isArray(rawRules)) {
    return DEFAULT_PULL_IMPORT_SETTINGS.rules.map((rule) => ({ ...rule }));
  }
  if (rawRules.length === 0) {
    return [];
  }

  const rules = rawRules
    .map((rawRule, index) => normalizeRule(rawRule, index))
    .filter((rule): rule is PullImportRuleSettings => rule != null);

  return rules.length > 0
    ? rules
    : DEFAULT_PULL_IMPORT_SETTINGS.rules.map((rule) => ({ ...rule }));
}

function normalizeRule(
  rawRule: unknown,
  index: number,
): PullImportRuleSettings | null {
  if (!isRecord(rawRule)) {
    return null;
  }

  const contentTypes = normalizeContentTypes(rawRule.contentTypes);
  return {
    id:
      normalizeString(rawRule.id, "") ||
      (index === 0 ? DEFAULT_PULL_IMPORT_RULE_ID : createRuleId()),
    name: normalizeString(rawRule.name, "") || `Import rule ${index + 1}`,
    enabled: typeof rawRule.enabled === "boolean" ? rawRule.enabled : true,
    contentTypes,
    targetFolderPath: normalizePath(
      normalizeString(rawRule.targetFolderPath, DEFAULT_MEMEX_IMPORTS_FOLDER),
    ),
  };
}

function normalizeContentTypes(rawValue: unknown): ObsidianImportContentType[] {
  if (!Array.isArray(rawValue)) {
    return ["web"];
  }

  const contentTypes = rawValue.filter(
    (value): value is ObsidianImportContentType =>
      typeof value === "string" &&
      OBSIDIAN_IMPORT_CONTENT_TYPES.includes(
        value as ObsidianImportContentType,
      ),
  );

  return [...new Set(contentTypes)];
}

function normalizePollInterval(rawValue: unknown): number {
  const numericValue =
    typeof rawValue === "number"
      ? rawValue
      : typeof rawValue === "string"
        ? Number.parseFloat(rawValue)
        : DEFAULT_PULL_IMPORT_INTERVAL_MINUTES;

  if (!Number.isFinite(numericValue)) {
    return DEFAULT_PULL_IMPORT_INTERVAL_MINUTES;
  }

  return Math.min(
    MAX_POLL_INTERVAL_MINUTES,
    Math.max(1, Math.round(numericValue)),
  );
}

function normalizeVaultPath(rawValue: unknown, fallback: string): string {
  return normalizePath(normalizeString(rawValue, fallback) || fallback);
}

function createRuleId(): string {
  const randomValue =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `rule-${randomValue}`;
}
