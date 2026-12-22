import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type {
  FeatureFlagsConfig,
  UserSettings,
} from "@app/common/features/users/types";
import { serializeFeatureFlagSettingsConfig } from "@app/common/features/feature-flags/types";
import {
  buildSettingsConfig,
  buildSettingsFromStorageConfig,
} from "./settings-backfill";

/**
 * Builds the settings again after the stored config of one setting gets
 * the values in `config`. The other values of that config stay.
 */
export async function mergeStoredSettingConfig(
  settings: UserSettings | undefined,
  settingId: string,
  config: Partial<Record<string, unknown>>,
): Promise<UserSettings> {
  const storedConfigs = buildSettingsConfig(settings);
  storedConfigs[settingId] = {
    ...storedConfigs[settingId],
    ...config,
  };
  return buildSettingsFromStorageConfig(storedConfigs);
}

/** Builds the settings again with a new stored feature flags config. */
export async function replaceStoredFeatureFlagConfig(
  settings: UserSettings | undefined,
  config: FeatureFlagsConfig,
): Promise<UserSettings> {
  const storedConfigs = buildSettingsConfig(settings);
  storedConfigs[SETTINGS_CONFIG.featureFlags.id] =
    serializeFeatureFlagSettingsConfig({
      config,
    });
  return buildSettingsFromStorageConfig(storedConfigs);
}

/**
 * Builds the settings again after a change to the default highlight color
 * or to the value of one highlight color.
 */
export async function patchStoredHighlightColorsConfig(
  settings: UserSettings | undefined,
  config: {
    defaultColor?: number;
    colorId?: string;
    colorValue?: string;
  },
): Promise<UserSettings> {
  const storedConfigs = buildSettingsConfig(settings);
  const highlightColorsId = SETTINGS_CONFIG.highlightColors.id;
  const currentConfig = storedConfigs[highlightColorsId] as
    | {
        colors?: Record<
          number,
          {
            id: string;
            label: string;
            value: string;
          }
        >;
      }
    | undefined;
  const updatedColors = { ...currentConfig?.colors };
  if (config.colorId !== undefined && config.colorValue !== undefined) {
    const numId = Number(config.colorId);
    if (Number.isFinite(numId)) {
      const existingColor = updatedColors[numId];
      updatedColors[numId] = {
        ...existingColor,
        id: config.colorId,
        value: config.colorValue,
        label: existingColor?.label ?? config.colorId,
      };
    }
  }
  if (config.defaultColor !== undefined) {
    storedConfigs[highlightColorsId] = {
      ...storedConfigs[highlightColorsId],
      defaultColor: config.defaultColor,
    };
  }
  storedConfigs[highlightColorsId] = {
    ...storedConfigs[highlightColorsId],
    colors: updatedColors,
  };
  return buildSettingsFromStorageConfig(storedConfigs);
}

/**
 * Returns the settings with a new value for one existing highlight color,
 * or null when the color does not exist.
 */
export function withHighlightColorValue(
  settings: UserSettings,
  colorId: string,
  value: string,
): UserSettings | null {
  const colorsDict = settings.highlightColors.config.colors;
  const numId = Number(colorId);
  if (!Number.isFinite(numId) || !colorsDict[numId]) {
    return null;
  }
  return {
    ...settings,
    highlightColors: {
      ...settings.highlightColors,
      config: {
        ...settings.highlightColors.config,
        colors: {
          ...colorsDict,
          [numId]: {
            ...colorsDict[numId],
            value,
          },
        },
      },
    },
  };
}
