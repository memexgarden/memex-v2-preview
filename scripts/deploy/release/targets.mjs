export const HOSTED_RAILWAY_SERVICE_BY_TARGET = Object.freeze({
  "backend-functions-always-on": "functions-always-on",
  "backend-functions-serverless": "functions-serverless",
  "backend-background-workers": "background-workers",
  "backend-provider-runtime": "provider-runtime",
  "backend-user-data-migration-worker": "user-data-migration-worker",
  "backend-auth": "memex-auth",
  "backend-rest": "memex-rest",
  "backend-rest-gateway": "memex-rest-gateway",
  "backend-storage-gateway": "memex-storage-gateway",
  "backend-realtime": "memex-realtime",
});

export const HOSTED_TARGET_IDS = [
  "web",
  "edge",
  "backend-migrations",
  ...Object.keys(HOSTED_RAILWAY_SERVICE_BY_TARGET),
];

export const RELEASE_TARGET_IDS = [
  ...HOSTED_TARGET_IDS,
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

const RELEASE_TARGET_SET = new Set(RELEASE_TARGET_IDS);

export const WORKFLOW_TARGETS = {
  backend: [...HOSTED_TARGET_IDS],
  mobileOta: ["mobile-ota-ios", "mobile-ota-android"],
  mobileNative: ["mobile-native-ios", "mobile-native-android"],
  extension: ["extension"],
  obsidian: ["obsidian"],
  sdk: ["sdk"],
  agentPlugins: ["plugin-claude", "plugin-chatgpt", "plugin-grok"],
};

export function assertKnownTargetId(targetId) {
  if (!RELEASE_TARGET_SET.has(targetId)) {
    throw new Error(
      `Unknown release target "${targetId}". Expected one of: ${RELEASE_TARGET_IDS.join(", ")}`,
    );
  }
}
