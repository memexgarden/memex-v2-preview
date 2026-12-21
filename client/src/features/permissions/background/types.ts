import type { BackgroundModuleRemoteInterface } from "@/background-worker/common";

export interface PermissionsBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<PermissionsBackgroundEvents> {
  hasFullPageAccess(): Promise<boolean>;
  hasScriptingAccess(): Promise<boolean>;
}

export type PermissionsBackgroundEvents = {};

export type PermissionsBackgroundState = {};
