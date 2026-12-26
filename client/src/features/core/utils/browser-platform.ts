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

/** The kind of device the browser runs on. An iPad counts as iOS. */
export function getBrowserPlatform(): "desktop" | "ios" | "android" {
  const browserIdentity = getBrowserIdentity();

  if (isIOSUserAgent(browserIdentity)) {
    return "ios";
  }

  return isAndroidUserAgent(browserIdentity) ? "android" : "desktop";
}
