import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";

export function getAiChatSettingsFor(
  storedAiChatSettings: UserSettings["aiChat"] | undefined,
) {
  const settings = storedAiChatSettings ?? SETTINGS_CONFIG.aiChat;

  return {
    ...SETTINGS_CONFIG.aiChat,
    ...settings,
    config: {
      ...SETTINGS_CONFIG.aiChat.config,
      ...settings.config,
      default_models: {
        ...SETTINGS_CONFIG.aiChat.config.default_models,
        ...settings.config.default_models,
      },
      default_thinking_levels: {
        ...SETTINGS_CONFIG.aiChat.config.default_thinking_levels,
        ...settings.config.default_thinking_levels,
      },
      providerRuntime: {
        ...SETTINGS_CONFIG.aiChat.config.providerRuntime,
        ...settings.config.providerRuntime,
        connections: {
          ...SETTINGS_CONFIG.aiChat.config.providerRuntime.connections,
          ...settings.config.providerRuntime?.connections,
        },
      },
    },
  };
}

export type AIChatSettings = ReturnType<typeof getAiChatSettingsFor>;
