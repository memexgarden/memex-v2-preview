import type { AuthOAuthMode } from "@/features/auth/ui/logic-types";
import type { HostEnvironment } from "@/features/ui-environment/types";
import type { OAuthProviderId } from "@app/common/features/auth/services/types";
import { MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM } from "@app/common/features/auth/types";
import { parseConnectInstanceSearch } from "@app/common/features/core/utils/instance/memex-services-contracts";
import { getClientPublicEndpoints } from "@/features/core/utils/api-url";
import type { SubscriptionOAuthProvider } from "../services/types";
export interface AuthPageRuntimeConfigParams {
  search: string;
  isFramed?: boolean;
  /** The page belongs to the installed extension. */
  isExtensionPage?: boolean;
  isLocalRuntime: boolean;
  isEmulator: boolean;
  isSelfHostedRuntime?: boolean;
  hostname?: string;
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  hostEnvironment?: HostEnvironment;
  subscriptionOAuthProviders: readonly SubscriptionOAuthProvider[];
  instanceOAuthProviders?: readonly string[];
}
export interface AuthPageRuntimeConfig {
  oauthMode: AuthOAuthMode;
  isMobileWebView: boolean;
  oauthProviders: Extract<
    OAuthProviderId,
    "apple" | "google" | "twitter" | "github" | "chatgpt" | "claude" | "grok"
  >[];
  /** In the setup dialog of a self-hosted instance. */
  isFramedConnectPage: boolean;
  shouldUseHostedPopup: boolean;
  isExtensionPage: boolean;
  shouldEnableExtensionPreflight: boolean;
}
const DEFAULT_MOBILE_OAUTH_CALLBACK_URL = "memex://auth/callback";

function isAppleMobileDevice(params: AuthPageRuntimeConfigParams): boolean {
  const platform = params.platform ?? "";
  const userAgent = params.userAgent ?? "";
  const maxTouchPoints = params.maxTouchPoints ?? 0;
  return (
    /iPad|iPhone|iPod/.test(platform) ||
    /iPad|iPhone|iPod/.test(userAgent) ||
    (platform === "MacIntel" && maxTouchPoints > 1)
  );
}
export function resolveMobileOAuthCallbackUrl(search: string): string {
  const callbackUrl = new URLSearchParams(search)
    .get(MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM)
    ?.trim();
  return callbackUrl?.length ? callbackUrl : DEFAULT_MOBILE_OAUTH_CALLBACK_URL;
}
/** What the sign-in page reads from its browser window, if it has one. */
export function readBrowserParams(
  getHostEnvironment: (
    browserWindow: Window,
  ) => HostEnvironment | null | undefined,
) {
  if (typeof window === "undefined") return { search: "" };
  const { userAgent, platform, maxTouchPoints } = window.navigator;
  return {
    search: window.location.search,
    isFramed: window.parent !== window,
    isExtensionPage: window.location.protocol === "chrome-extension:",
    hostname: window.location.hostname,
    userAgent,
    platform,
    maxTouchPoints,
    hostEnvironment: getHostEnvironment(window) ?? undefined,
  };
}
export function getAuthPageRuntimeConfig(
  params: AuthPageRuntimeConfigParams,
): AuthPageRuntimeConfig {
  const isMobileWebView = params.hostEnvironment?.presentation === "touch";
  const hasNativeOAuth =
    params.hostEnvironment?.capabilities.nativeOAuth === true;
  const shouldOfferAppleOAuth = isMobileWebView && isAppleMobileDevice(params);
  const hostname = (params.hostname ?? "").trim().toLowerCase();
  const instanceHostname = new URL(getClientPublicEndpoints().publicOrigin)
    .hostname;
  const isCanonicalHostedOrigin =
    hostname === instanceHostname || hostname.endsWith(`.${instanceHostname}`);
  const socialProviders = [
    ...(shouldOfferAppleOAuth ? (["apple"] as const) : []),
    "google",
    "twitter",
    ...(params.isSelfHostedRuntime ? (["github"] as const) : []),
  ] as const;
  const instanceProviders = params.instanceOAuthProviders;
  const isFramedConnectPage =
    params.isFramed === true &&
    parseConnectInstanceSearch(params.search) !== null;
  const isExtensionPage = params.isExtensionPage === true;
  return {
    oauthMode: hasNativeOAuth ? "mobile-bridge" : "redirect",
    isMobileWebView,
    isFramedConnectPage,
    isExtensionPage,
    oauthProviders: [
      ...params.subscriptionOAuthProviders,
      ...(instanceProviders
        ? socialProviders.filter((provider) =>
            instanceProviders.includes(provider),
          )
        : socialProviders),
    ],
    // The providers refuse to load in a frame, and they return only to a web
    // address of the server, not to a page of the extension.
    shouldUseHostedPopup:
      isFramedConnectPage ||
      isExtensionPage ||
      (!hasNativeOAuth &&
        !params.isLocalRuntime &&
        !params.isEmulator &&
        !params.isSelfHostedRuntime &&
        hostname.length > 0 &&
        !isCanonicalHostedOrigin),
    shouldEnableExtensionPreflight: !hasNativeOAuth,
  };
}
