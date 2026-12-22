import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  buildMobileWebViewUrl,
  rewriteMobileOAuthAuthorizeUrl,
  type SupportedMobileOAuthProvider,
} from "../ui/mobile-webview-bridge";
import { resolveInitialMobileWebViewUrl } from "./auth-callback-routing";
import type { MobilePlatform } from "../services/native-runtime-service";
import { getJwtIssuer } from "~/utils/jwt";
import { nativeAuthIssuerMatchesBackend } from "~/utils/backend-origin";

export const MOBILE_APP_OAUTH_CALLBACK_URL = "memex://auth/callback";

export const shouldUseEmbeddedOAuthOverlay = (
  provider: SupportedMobileOAuthProvider,
  platform: MobilePlatform,
): boolean => platform === "android" && provider !== "google";

export const rewriteInterceptedOAuthAuthorizeUrl = (params: {
  authorizeUrl: string;
  callbackUrl: string;
  platform: MobilePlatform;
}): string =>
  rewriteMobileOAuthAuthorizeUrl({
    authorizeUrl: params.authorizeUrl,
    callbackUrl: params.callbackUrl,
    platform: params.platform,
  });

export const doesAuthSessionMatchApiUrl = (
  session: AuthSessionPayload | null,
  apiUrl: string,
): boolean => {
  if (!session) {
    return true;
  }

  const issuer = getJwtIssuer(session.accessToken);
  if (!issuer) {
    return false;
  }

  try {
    const expectedUrl = new URL(apiUrl);
    const issuerUrl = new URL(issuer);
    return (
      issuerUrl.origin === expectedUrl.origin ||
      nativeAuthIssuerMatchesBackend(issuer, apiUrl) ||
      areEquivalentLocalOrigins(issuerUrl, expectedUrl)
    );
  } catch {
    return false;
  }
};

const isLocalNetworkHost = (host: string): boolean => {
  const normalizedHost = host.toLowerCase();
  if (
    normalizedHost === "127.0.0.1" ||
    normalizedHost === "localhost" ||
    normalizedHost === "0.0.0.0" ||
    normalizedHost === "::1"
  ) {
    return true;
  }

  if (normalizedHost.startsWith("192.168.")) {
    return true;
  }

  if (normalizedHost.startsWith("10.")) {
    return true;
  }

  const privateNetworkMatch = normalizedHost.match(/^172\.(\d+)\./);
  if (!privateNetworkMatch) {
    return false;
  }

  const secondOctet = Number(privateNetworkMatch[1]);
  return secondOctet >= 16 && secondOctet <= 31;
};

const areEquivalentLocalOrigins = (issuerUrl: URL, expectedUrl: URL): boolean =>
  issuerUrl.protocol === "http:" &&
  expectedUrl.protocol === "http:" &&
  issuerUrl.port === expectedUrl.port &&
  isLocalNetworkHost(issuerUrl.hostname) &&
  isLocalNetworkHost(expectedUrl.hostname);

export const buildWebOAuthCompletionUrl = (params: {
  callbackUrl: string;
  mobileOAuthCallbackUrl: string;
  mobileAuthUrl: string;
  mobilePlatform: MobilePlatform;
}): string => {
  const hostedAuthUrl = new URL(
    buildMobileWebViewUrl(params.mobileAuthUrl, {
      mobilePlatform: params.mobilePlatform,
      mobileOAuthCallbackUrl: params.mobileOAuthCallbackUrl,
    }),
  );
  const callback = new URL(params.callbackUrl);

  if (isNativeOAuthCallbackUrl(params.callbackUrl)) {
    // The native app owns its verifier across a cold start; the WebView
    // asks for the native result once its auth listener is installed.
    hostedAuthUrl.searchParams.set("resumeNativeOAuth", "1");
    return hostedAuthUrl.href;
  }
  // Every sign-in the app starts is native. Any other callback can come
  // from anyone, so the auth page gets only its error, never a code or
  // tokens that would sign it in.
  for (const key of ["error", "error_description"]) {
    const value = callback.searchParams.get(key);
    if (value != null) {
      hostedAuthUrl.searchParams.set(key, value);
    }
  }

  return hostedAuthUrl.toString();
};

/**
 * Checks for the native OAuth request and provider parameters.
 * NativeOAuthService verifies the pending request.
 */
export const isNativeOAuthCallbackUrl = (url: string): boolean => {
  try {
    const callback = new URL(url);
    return (
      callback.searchParams.has("memex_native_oauth") &&
      callback.searchParams.has("memex_native_provider")
    );
  } catch {
    return false;
  }
};

/**
 * Whether a URL carries a session in its fragment, as an OAuth callback does.
 * A Memex page that loads it signs in with that session.
 */
export const hasAuthSessionFragment = (url: string): boolean => {
  try {
    const fragment = new URLSearchParams(new URL(url).hash.slice(1));
    return fragment.has("access_token") && fragment.has("refresh_token");
  } catch {
    return false;
  }
};

/** The URL without a session fragment; other URLs stay as they are. */
export const withoutAuthSessionFragment = (url: string): string => {
  if (!hasAuthSessionFragment(url)) {
    return url;
  }
  const parsed = new URL(url);
  parsed.hash = "";
  return parsed.toString();
};

export function resolveInitialWelcomeWebViewUrl(params: {
  initialSharedUrl: string | undefined;
  shouldWaitForInitialShareIntent: boolean;
  mobileDashboardUrl: string;
  mobileAuthUrl: string;
  mobilePlatform: MobilePlatform;
  rawOAuthCallbackUrl: string | undefined;
  mobileOAuthCallbackUrl: string;
}): string | null {
  if (params.initialSharedUrl || params.shouldWaitForInitialShareIntent) {
    return null;
  }

  return resolveInitialMobileWebViewUrl({
    defaultUrl: params.mobileDashboardUrl,
    rawOAuthCallbackUrl: params.rawOAuthCallbackUrl,
    expectedCallbackUrl: params.mobileOAuthCallbackUrl,
    buildCompletionUrl: (callbackUrl) =>
      buildWebOAuthCompletionUrl({
        callbackUrl,
        mobileOAuthCallbackUrl: params.mobileOAuthCallbackUrl,
        mobileAuthUrl: params.mobileAuthUrl,
        mobilePlatform: params.mobilePlatform,
      }),
  });
}
