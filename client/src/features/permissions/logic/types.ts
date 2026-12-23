import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";

export interface PermissionsBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<PermissionsBackgroundEvents> {
  hasFullPageAccess(): Promise<boolean>;
  hasScriptingAccess(): Promise<boolean>;
}

export type PermissionsBackgroundEvents = {};

export type PermissionsBackgroundState = {};
