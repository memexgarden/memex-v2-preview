import { BackgroundModuleRemoteInterface } from "@/background-worker/common";

export interface TutorialBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<TutorialBackgroundEvent> {
  setupTutorialSession(): Promise<{ uid: string }>;
}

export interface TutorialBackgroundState {}

export type TutorialBackgroundEvent = {};
