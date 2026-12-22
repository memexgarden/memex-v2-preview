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

interface BrowserIdentity {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  userAgentDataPlatform?: string;
}

function getBrowserIdentity(): BrowserIdentity {
  if (typeof navigator === "undefined") {
    return {
      userAgent: "",
      platform: "",
      maxTouchPoints: 0,
    };
  }

  const navigatorLike = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };

  return {
    userAgent: navigatorLike.userAgent,
    platform: navigatorLike.platform,
    maxTouchPoints: navigatorLike.maxTouchPoints ?? 0,
    userAgentDataPlatform: navigatorLike.userAgentData?.platform,
  };
}

function isIOSUserAgent(params: BrowserIdentity): boolean {
  const lowerUserAgent = params.userAgent.toLowerCase();

  if (params.userAgentDataPlatform === "iOS") {
    return true;
  }

  if (/ipad|iphone|ipod/.test(lowerUserAgent)) {
    return true;
  }

  return params.platform === "MacIntel" && params.maxTouchPoints > 1;
}

function isAndroidUserAgent(params: BrowserIdentity): boolean {
  return /android/.test(params.userAgent.toLowerCase());
}

export function getWebsiteDownloadInfo(): WebsiteDownloadInfo {
  const browserIdentity = getBrowserIdentity();

  if (isIOSUserAgent(browserIdentity)) {
    return WEB_DOWNLOAD_TARGETS.ios;
  }

  if (isAndroidUserAgent(browserIdentity)) {
    return WEB_DOWNLOAD_TARGETS.android;
  }

  return WEB_DOWNLOAD_TARGETS.chrome;
}
