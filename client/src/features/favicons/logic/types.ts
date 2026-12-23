import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";

export type FaviconsBackgroundEvent = {
  type: "getFaviconForDomain";
  domain: string;
};

export interface FaviconsBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<FaviconsBackgroundEvent> {
  getFaviconDataUrlForDomain(domain: string): Promise<string | undefined>;
}

export interface FaviconsBackgroundState {}
