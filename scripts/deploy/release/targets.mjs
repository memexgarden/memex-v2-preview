export const RELEASE_TARGET_IDS = [
  "backend",
  "mobile-ota-ios",
  "mobile-ota-android",
  "mobile-native-ios",
  "mobile-native-android",
  "extension",
  "obsidian",
  "sdk",
  "plugin-claude",
  "plugin-chatgpt",
  "plugin-grok",
];

export const RELEASE_TARGET_SET = new Set(RELEASE_TARGET_IDS);

export const WORKFLOW_TARGETS = {
  backend: ["backend"],
  mobileOta: ["mobile-ota-ios", "mobile-ota-android"],
  mobileNative: ["mobile-native-ios", "mobile-native-android"],
  extension: ["extension"],
  obsidian: ["obsidian"],
  sdk: ["sdk"],
  agentPlugins: ["plugin-claude", "plugin-chatgpt", "plugin-grok"],
};

export const WORKFLOW_KEYS = Object.keys(WORKFLOW_TARGETS);

export function assertKnownTargetId(targetId) {
  if (!RELEASE_TARGET_SET.has(targetId)) {
    throw new Error(
      `Unknown release target "${targetId}". Expected one of: ${RELEASE_TARGET_IDS.join(", ")}`,
    );
  }
}
