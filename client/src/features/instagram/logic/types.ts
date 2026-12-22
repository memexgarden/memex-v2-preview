import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";

export type InstagramBackgroundEvent = { type: "nothing" };

export interface InstagramBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<InstagramBackgroundEvent> {
  getVideoMutedPreference(): Promise<boolean | null>;
  setVideoMutedPreference(muted: boolean): Promise<void>;
}
