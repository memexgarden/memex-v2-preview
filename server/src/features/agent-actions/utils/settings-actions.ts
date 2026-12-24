import { Effect } from "effect";
import { ActionInputError } from "./action-input-error";
import type { UserSettings } from "@app/common/features/users/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync } from "../../core/utils/attempt";

type SafeSettingsKey =
  | "shortcuts"
  | "highlightColors"
  | "searchResultDateFormat"
  | "xIntegration"
  | "instagramIntegration"
  | "aiChat"
  | "inpageUi"
  | "resultTemplates";

const SAFE_SETTINGS_KEYS: readonly SafeSettingsKey[] = [
  "shortcuts",
  "highlightColors",
  "searchResultDateFormat",
  "xIntegration",
  "instagramIntegration",
  "aiChat",
  "inpageUi",
  "resultTemplates",
];

const SAFE_AI_CHAT_CONFIG_KEYS = [
  "masterPrompt",
  "selectedModels",
  "selectedModelsMode",
  "selectedModelId",
  "selectedModelSource",
  "selectedThinkingLevel",
  "default_models",
  "default_thinking_levels",
] as const;

const SAFE_SETTINGS_PATHS = new Set([
  "shortcuts.enabled",
  "shortcuts.actions",
  "shortcuts.actionRibbonOrder",
  "shortcuts.blocklist",
  "highlightColors.colors",
  "highlightColors.defaultColor",
  "searchResultDateFormat.shortDatePattern",
  "searchResultDateFormat.longDatePattern",
  "xIntegration.enabledSaveTypes",
  "instagramIntegration.enabledSaveTypes",
  "aiChat.masterPrompt",
  "aiChat.selectedModels",
  "aiChat.selectedModelsMode",
  "aiChat.selectedModelId",
  "aiChat.selectedThinkingLevel",
  "inpageUi",
  "resultTemplates",
]);

function requireUserId(deps: FunctionHandlerDeps): string {
  if (!deps.userId) throw new Error("User ID is required");
  return deps.userId;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    throw new ActionInputError("Expected an object");
  }
  return value as Record<string, unknown>;
}

function pickRecordKeys(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  const source = asRecord(value);
  return Object.fromEntries(
    keys
      .filter((key) => Object.prototype.hasOwnProperty.call(source, key))
      .map((key) => [key, source[key]]),
  );
}

function sanitizeSettingForRead(
  key: SafeSettingsKey,
  value: UserSettings[SafeSettingsKey],
): unknown {
  if (key === "aiChat") {
    const setting = value as UserSettings["aiChat"];
    return {
      ...setting,
      config: pickRecordKeys(setting.config, SAFE_AI_CHAT_CONFIG_KEYS),
    };
  }
  return value;
}

function selectSafeSettings(
  settings: UserSettings,
  sections: readonly string[] = [],
): Record<string, unknown> {
  const requestedKeys = new Set<SafeSettingsKey>();
  for (const section of sections) {
    if (section === "integrationSaveTypes") {
      requestedKeys.add("xIntegration");
      requestedKeys.add("instagramIntegration");
    } else if (section === "aiDefaults") {
      requestedKeys.add("aiChat");
    } else if (SAFE_SETTINGS_KEYS.includes(section as SafeSettingsKey)) {
      requestedKeys.add(section as SafeSettingsKey);
    }
  }
  const keys = requestedKeys.size > 0 ? [...requestedKeys] : SAFE_SETTINGS_KEYS;
  return Object.fromEntries(
    keys.map((key) => [key, sanitizeSettingForRead(key, settings[key])]),
  );
}

export function getSafeSettings(
  deps: FunctionHandlerDeps,
  sections?: readonly string[],
): Effect.Effect<Record<string, unknown>, unknown> {
  return Effect.gen(function* () {
    const settings = yield* attempt(() =>
      deps.storage.user.getUserSettingsForSettingsRoute(requireUserId(deps)),
    );
    if (!settings) return {};
    return yield* attemptSync(() => selectSafeSettings(settings, sections));
  });
}

function applySettingsUpdates(
  current: UserSettings,
  updates: readonly unknown[],
): UserSettings {
  const next = structuredClone(current);
  for (const rawUpdate of updates) {
    const update = asRecord(rawUpdate);
    if (typeof update.path !== "string") {
      throw new ActionInputError("Each settings update requires a path");
    }
    if (!SAFE_SETTINGS_PATHS.has(update.path)) {
      throw new ActionInputError(
        `Unsupported or sensitive setting path: ${update.path}`,
      );
    }
    const [section, ...pathSegments] = update.path.split(".");
    if (!SAFE_SETTINGS_KEYS.includes(section as SafeSettingsKey)) {
      throw new ActionInputError(
        `Unsupported or sensitive setting path: ${update.path}`,
      );
    }
    if (section === "inpageUi" || section === "resultTemplates") {
      if (pathSegments.length > 0) {
        throw new ActionInputError(`Unsupported settings path: ${update.path}`);
      }
      (next as unknown as Record<string, unknown>)[section] = update.value;
      continue;
    }

    if (update.path === "shortcuts.actionRibbonOrder") {
      next.inpageUi = next.inpageUi.map((item) =>
        item.id === "sidebarTrigger"
          ? {
              ...item,
              localConfig: {
                ...asRecord(item.localConfig),
                actionRibbonOrder: update.value,
              } as never,
            }
          : item,
      );
      continue;
    }

    const setting = asRecord(
      (next as unknown as Record<string, unknown>)[section],
    );
    const config = asRecord(setting.config);
    const configPath =
      section === "shortcuts" && pathSegments[0] === "actions"
        ? ["actions"]
        : pathSegments[0] === "defaultModels"
          ? ["default_models"]
          : pathSegments[0] === "defaultThinkingLevels"
            ? ["default_thinking_levels"]
            : pathSegments;
    if (configPath.length !== 1) {
      throw new ActionInputError(`Unsupported settings path: ${update.path}`);
    }
    if (configPath[0] === "actions") {
      setting.actions = update.value;
    } else if (
      section === "highlightColors" &&
      configPath[0] === "defaultColor"
    ) {
      setting.localConfig = {
        ...asRecord(setting.localConfig),
        defaultColor: update.value,
      };
    } else {
      setting.config = { ...config, [configPath[0]]: update.value };
    }
  }

  return next;
}

export function updateSafeSettings(
  input: Record<string, unknown>,
  deps: FunctionHandlerDeps,
): Effect.Effect<Record<string, unknown>, unknown> {
  return Effect.gen(function* () {
    const { updates } = input;
    if (!Array.isArray(updates) || updates.length === 0) {
      return yield* Effect.fail(
        new ActionInputError("updates must be a non-empty path/value array"),
      );
    }

    const userId = yield* attemptSync(() => requireUserId(deps));
    const current = yield* attempt(() =>
      deps.storage.user.getUserSettingsForSettingsRoute(userId),
    );
    if (!current) {
      return yield* Effect.fail(new Error("User settings are unavailable"));
    }
    const next = yield* attemptSync(() =>
      applySettingsUpdates(current, updates),
    );
    yield* attempt(() => deps.storage.user.setUserSettings(userId, next));
    return yield* getSafeSettings(deps);
  });
}

export function updateSettingsBlocklist(
  input: Record<string, unknown>,
  deps: FunctionHandlerDeps,
): Effect.Effect<Record<string, unknown>, unknown> {
  if (
    !Array.isArray(input.patterns) ||
    input.patterns.some((item) => typeof item !== "string")
  ) {
    return Effect.fail(
      new ActionInputError("blocklist must be an array of strings"),
    );
  }
  return updateSafeSettings(
    { updates: [{ path: "shortcuts.blocklist", value: input.patterns }] },
    deps,
  );
}
