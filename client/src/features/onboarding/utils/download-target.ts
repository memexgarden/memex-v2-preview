import { getBrowserPlatform } from "@/features/core/utils/browser-platform";
import { IconKeys } from "@/features/icons/types";
import {
  CHROME_WEBSTORE_DOWNLOAD_URL,
  IOS_APP_STORE_URL,
  ANDROID_PLAY_STORE_URL,
} from "../types";

type WebsiteDownloadPlatform = "chrome" | "ios" | "android";

export interface WebsiteDownloadInfo {
  platform: WebsiteDownloadPlatform;
  href: string;
  icon: IconKeys;
  defaultText: string;
  buttonText: string;
}

const WEB_DOWNLOAD_TARGETS: Record<
  WebsiteDownloadPlatform,
  WebsiteDownloadInfo
> = {
  chrome: {
    platform: "chrome",
    href: CHROME_WEBSTORE_DOWNLOAD_URL,
    icon: "chrome",
    defaultText: "Download",
    buttonText: "Download",
  },
  ios: {
    platform: "ios",
    href: IOS_APP_STORE_URL,
    icon: "apple",
    defaultText: "Download",
    buttonText: "Download",
  },
  android: {
    platform: "android",
    href: ANDROID_PLAY_STORE_URL,
    icon: "googlePlay",
    defaultText: "Download",
    buttonText: "Download",
  },
};

export function getWebsiteDownloadInfo(): WebsiteDownloadInfo {
  const platform = getBrowserPlatform();

  return WEB_DOWNLOAD_TARGETS[platform === "desktop" ? "chrome" : platform];
}
