import type { MobilePlatform } from "../services/native-runtime-service";

const DEFAULT_IOS_SAFARI_VERSION = "17.0";

const isHostnameMatchingDomain = (hostname: string, domain: string): boolean =>
  hostname === domain || hostname.endsWith(`.${domain}`);

export function shouldUseDefaultMobileWebViewUserAgent(
  url: string | null | undefined,
): boolean {
  if (!url) {
    return false;
  }

  try {
    const hostname = new URL(url).hostname.toLowerCase();

    return (
      isHostnameMatchingDomain(hostname, "youtube.com") ||
      isHostnameMatchingDomain(hostname, "youtu.be") ||
      isHostnameMatchingDomain(hostname, "youtube-nocookie.com")
    );
  } catch {
    return false;
  }
}

function normalizeIosSafariVersion(osVersion: string | undefined): {
  dotted: string;
  underscored: string;
} {
  const match = /^(\d+)(?:\.(\d+))?/.exec(osVersion?.trim() ?? "");
  const dotted = match
    ? `${match[1]}.${match[2] ?? "0"}`
    : DEFAULT_IOS_SAFARI_VERSION;
  return {
    dotted,
    underscored: dotted.replace(/\./g, "_"),
  };
}

export const getMobileBrowserUserAgent = (
  deviceType: "phone" | "tablet",
  platform: MobilePlatform,
  osVersion?: string,
): string => {
  if (platform === "ios") {
    const version = normalizeIosSafariVersion(osVersion);
    return deviceType === "tablet"
      ? `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version.dotted} Mobile/15E148 Safari/604.1`
      : `Mozilla/5.0 (iPhone; CPU iPhone OS ${version.underscored} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version.dotted} Mobile/15E148 Safari/604.1`;
  }

  return "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.122 Mobile Safari/537.36";
};

export const getMobileBrowserUserAgentForUrl = (
  url: string | null | undefined,
  deviceType: "phone" | "tablet",
  runtime: MobilePlatform | { platform: MobilePlatform; osVersion?: string },
): string | undefined => {
  if (shouldUseDefaultMobileWebViewUserAgent(url)) {
    return undefined;
  }

  const platform = typeof runtime === "string" ? runtime : runtime.platform;
  const osVersion = typeof runtime === "string" ? undefined : runtime.osVersion;
  return getMobileBrowserUserAgent(deviceType, platform, osVersion);
};
