import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RELEASE_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:\.\d+)?$/;
const OBSIDIAN_RELEASE_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const SDK_RELEASE_VERSION_PATTERN =
  /^(?:\d{4}\.\d{2}\.\d{3,}|(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;
const STRICT_SEMVER_PATTERN =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const CLAUDE_PLUGIN_VERSION_PATTERN = STRICT_SEMVER_PATTERN;
const CHATGPT_PLUGIN_VERSION_PATTERN = RELEASE_VERSION_PATTERN;
const GROK_PLUGIN_VERSION_PATTERN = STRICT_SEMVER_PATTERN;
const MOBILE_APP_RELEASE_VERSION_PATTERN = /^\d{4}\.\d{1,2}\.\d+$/;
const POSITIVE_INTEGER_STRING_PATTERN = /^[1-9]\d*$/;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const repoRoot = path.resolve(__dirname, "../..");

export function assertReleaseVersionConfig(config) {
  if (!RELEASE_VERSION_PATTERN.test(config.version)) {
    throw new Error(
      `Release version must be x.y.z or x.y.z.n, received ${config.version}`,
    );
  }

  if (!SDK_RELEASE_VERSION_PATTERN.test(config.sdk?.version ?? "")) {
    throw new Error(
      `SDK release version must be valid semver or YYYY.MM.DDV, received ${config.sdk?.version}`,
    );
  }

  if (!CLAUDE_PLUGIN_VERSION_PATTERN.test(config.claudePlugin?.version ?? "")) {
    throw new Error(
      `Claude plugin version must be x.y.z, received ${config.claudePlugin?.version}`,
    );
  }

  if (
    !CHATGPT_PLUGIN_VERSION_PATTERN.test(config.chatgptPlugin?.version ?? "")
  ) {
    throw new Error(
      `ChatGPT plugin version must be x.y.z or x.y.z.n, received ${config.chatgptPlugin?.version}`,
    );
  }

  if (
    config.grokPlugin !== undefined &&
    !GROK_PLUGIN_VERSION_PATTERN.test(config.grokPlugin?.version ?? "")
  ) {
    throw new Error(
      `Grok plugin version must be x.y.z, received ${config.grokPlugin?.version}`,
    );
  }

  assertMobileAppReleaseVersion(config, "android");
  assertMobileAppReleaseVersion(config, "ios");

  if (!OBSIDIAN_RELEASE_VERSION_PATTERN.test(config.obsidian?.version ?? "")) {
    throw new Error(
      `Obsidian release version must be x.y.z, received ${config.obsidian?.version}`,
    );
  }

  if (
    !OBSIDIAN_RELEASE_VERSION_PATTERN.test(config.obsidian?.minAppVersion ?? "")
  ) {
    throw new Error(
      `Obsidian minAppVersion must be x.y.z, received ${config.obsidian?.minAppVersion}`,
    );
  }

  return config;
}

function getMobileAppReleaseVersionValue(config, platform) {
  return config.mobileApp?.[platform]?.version ?? config.mobileApp?.version;
}

function assertMobileAppReleaseVersion(config, platform) {
  const version = getMobileAppReleaseVersionValue(config, platform);

  if (!MOBILE_APP_RELEASE_VERSION_PATTERN.test(version ?? "")) {
    throw new Error(
      `Mobile app release version for ${platform} must be YYYY.M.N with N the day times 10000 plus the run (for example 2026.12.210042), received ${version}`,
    );
  }

  if (platform === "ios" && config.mobileApp?.ios?.buildNumber !== undefined) {
    const buildNumber = String(config.mobileApp.ios.buildNumber);
    if (!POSITIVE_INTEGER_STRING_PATTERN.test(buildNumber)) {
      throw new Error(
        `Mobile app iOS buildNumber must be a positive integer, received ${config.mobileApp.ios.buildNumber}`,
      );
    }
  }

  if (
    platform === "android" &&
    config.mobileApp?.android?.versionCode !== undefined
  ) {
    const versionCode = config.mobileApp.android.versionCode;
    if (
      !Number.isInteger(versionCode) ||
      versionCode < 1 ||
      versionCode > 2_100_000_000
    ) {
      throw new Error(
        `Mobile app Android versionCode must be an integer between 1 and 2100000000, received ${versionCode}`,
      );
    }
  }
}

export async function readReleaseVersionConfig(rootDir = repoRoot) {
  const configPath = path.join(rootDir, "config", "release-version.json");
  return assertReleaseVersionConfig(
    JSON.parse(await readFile(configPath, "utf8")),
  );
}

export function readReleaseVersionConfigSync(rootDir = repoRoot) {
  const configPath = path.join(rootDir, "config", "release-version.json");
  return assertReleaseVersionConfig(
    JSON.parse(readFileSync(configPath, "utf8")),
  );
}

export function applyReleaseVersionToExtensionManifest(manifest, config) {
  return {
    ...manifest,
    version: config.version,
  };
}

export function getObsidianReleaseVersion(config) {
  return config.obsidian.version;
}

export function getSdkReleaseVersion(config) {
  return config.sdk.version;
}

export function getMobileAppReleaseVersion(config, platform = "android") {
  const normalizedPlatform = platform === "ios" ? "ios" : "android";

  return getMobileAppReleaseVersionValue(config, normalizedPlatform);
}

export function getAndroidMobileAppReleaseVersion(config) {
  return getMobileAppReleaseVersion(config, "android");
}

export function getIosMobileAppReleaseVersion(config) {
  return getMobileAppReleaseVersion(config, "ios");
}

export function getIosMobileAppBuildNumber(config) {
  const value = config.mobileApp?.ios?.buildNumber;
  return value == null ? null : String(value);
}

export function getAndroidMobileAppVersionCode(config) {
  const value = config.mobileApp?.android?.versionCode;
  return value == null ? null : value;
}

export function getClaudePluginReleaseVersion(config) {
  return config.claudePlugin.version;
}

export function getChatgptPluginReleaseVersion(config) {
  const [major, minor, patch, revision] =
    config.chatgptPlugin.version.split(".");

  return revision == null
    ? `${major}.${minor}.${patch}`
    : `${major}.${minor}.${patch}-${revision}`;
}

export function getGrokPluginReleaseVersion(config) {
  return config.grokPlugin?.version ?? null;
}

export function getClaudePluginDownloadFileName() {
  return "memex-claude.zip";
}

export function getChatgptPluginDownloadFileName() {
  return "memex-chatgpt.zip";
}

export function getGrokPluginDownloadFileName() {
  return "memex-grok.zip";
}

export function getObsidianPluginDownloadFileName() {
  return "memex-obsidian.zip";
}

export function applyReleaseVersionToObsidianManifest(manifest, config) {
  return {
    ...manifest,
    version: getObsidianReleaseVersion(config),
    minAppVersion: config.obsidian.minAppVersion,
  };
}

export function createWebsiteVersionPayload(config) {
  return {
    version: config.version,
    obsidian: {
      minAppVersion: config.obsidian.minAppVersion,
    },
  };
}

export async function writeJsonFile(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 4)}\n`);
}
