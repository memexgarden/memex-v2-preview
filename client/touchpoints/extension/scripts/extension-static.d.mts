export const EXTENSION_ASSET_DIRS: string[];
export const EXTENSION_BUNDLED_FONTS_DIR: string;
export function acquireExtensionStaticSyncLock(
  appDir: string,
): Promise<() => Promise<void>>;
export function getExtensionOutDir(appDir: string): string;
export function getExtensionDevOutDir(appDir: string): string;
export function getSharedPublicFilesSourceDirs(appDir: string): string[];
export function getExtensionStaticWatchPaths(appDir: string): string[];
export function syncExtensionStaticFiles(options: {
  appDir: string;
  mode?: string;
  outDir?: string;
  includeDevHotUiResources?: boolean;
  writeStaticSyncToken?: boolean;
  useDevManifest?: boolean;
}): Promise<void>;
