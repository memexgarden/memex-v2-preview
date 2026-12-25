type MobileAppPlatformVersion = { version?: string };

/** The content of `config/release-version.json`, which the module checks. */
export type ReleaseVersionConfig = {
  version: string;
  sdk: { version: string };
  mobileApp: {
    version?: string;
    android?: MobileAppPlatformVersion & { versionCode?: number };
    ios?: MobileAppPlatformVersion & { buildNumber?: string | number };
  };
  claudePlugin: { version: string };
  chatgptPlugin: { version: string };
  grokPlugin?: { version: string };
  obsidian: { version: string; minAppVersion: string };
};

export function readReleaseVersionConfig(
  rootDir?: string,
): Promise<ReleaseVersionConfig>;
export function readReleaseVersionConfigSync(
  rootDir?: string,
): ReleaseVersionConfig;
export function getMobileAppReleaseVersion(
  config: ReleaseVersionConfig,
  platform?: string,
): string;
export function getIosMobileAppBuildNumber(
  config: ReleaseVersionConfig,
): string | null;
export function getAndroidMobileAppVersionCode(
  config: ReleaseVersionConfig,
): number | null;
export function getChatgptPluginReleaseVersion(
  config: ReleaseVersionConfig,
): string;
export function getChatgptPluginDownloadFileName(): string;
export function getGrokPluginDownloadFileName(): string;
export function applyReleaseVersionToObsidianManifest<Manifest extends object>(
  manifest: Manifest,
  config: ReleaseVersionConfig,
): Manifest & { version: string; minAppVersion: string };
export function createWebsiteVersionPayload(config: ReleaseVersionConfig): {
  version: string;
  obsidian: { minAppVersion: string };
};
