import { Effect } from "effect";
import type { AuthBackgroundRemoteInterface } from "@/features/auth/logic/types";
import type { OAuthProviderId } from "@app/common/features/auth/services/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  isTrustedHostedOAuthTokenMessage,
  replaceHostedOAuthPopup,
} from "@/features/auth/ui/hosted-oauth-popup";
import { toError } from "@/features/auth/utils/to-error";
import type { AuthSuccessPayload } from "./logic-types";
import type { AuthPageRuntimeConfig } from "./runtime";

const HOSTED_OAUTH_POPUP_POLL_INTERVAL_MS = 250;
// The provider a hosted popup's own page signs in with, so the auth client of
// that origin stores the sign-in and later takes its callback.
const HOSTED_POPUP_OAUTH_PROVIDER_PARAM = "startOAuth";

/**
 * In a hosted popup opened by `requestHostedPopupOAuth`, starts the
 * requested provider sign-in from this page. A signed-in user is relayed
 * to the opener as it is, without a new sign-in.
 */
export function startHostedPopupOAuth({
  auth,
  getSignal,
  getRuntimeConfig,
  signIn,
  reportError,
}: {
  auth: Pick<AuthBackgroundRemoteInterface, "getCurrentAuthUser">;
  getSignal: () => AbortSignal;
  getRuntimeConfig: () => AuthPageRuntimeConfig;
  signIn: (
    providerId: OAuthProviderId,
    runtimeConfig: AuthPageRuntimeConfig,
  ) => Promise<unknown>;
  reportError: (error: Error, context: string) => void;
}): Effect.Effect<void> {
  return Effect.suspend(() => {
    if (typeof window === "undefined" || !window.opener) return Effect.void;
    const signal = getSignal();
    const url = new URL(window.location.href);
    const providerId = url.searchParams.get(
      HOSTED_POPUP_OAUTH_PROVIDER_PARAM,
    ) as OAuthProviderId | null;
    if (
      !providerId ||
      url.searchParams.get("mode") !== "auth" ||
      !url.searchParams.get("requestId")
    ) {
      return Effect.void;
    }
    // The sign-in returns to this page without the start request.
    url.searchParams.delete(HOSTED_POPUP_OAUTH_PROVIDER_PARAM);
    const runtimeConfig = getRuntimeConfig();
    const isOffered =
      !runtimeConfig.shouldUseHostedPopup &&
      runtimeConfig.oauthMode === "redirect" &&
      runtimeConfig.oauthProviders.includes(
        providerId as (typeof runtimeConfig.oauthProviders)[number],
      );
    return Effect.gen(function* () {
      const currentUser = isOffered
        ? yield* Effect.interruptible(
            Effect.tryPromise({
              try: () => auth.getCurrentAuthUser(),
              catch: toError,
            }),
          )
        : null;
      // A page that opens again finds the start request in its URL.
      if (signal.aborted) return;
      yield* Effect.try({
        try: () =>
          window.history.replaceState(window.history.state, "", url.href),
        catch: toError,
      });
      if (!isOffered || (currentUser && !currentUser.isAnonymous)) return;
      yield* Effect.tryPromise({
        try: () => signIn(providerId, runtimeConfig),
        catch: toError,
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (getSignal().aborted) return;
          reportError(error, "Start hosted popup sign-in");
          // A page that opened again keeps the sign-in that it shows now.
          if (signal.aborted) return;
          url.searchParams.set("error_description", error.message);
          window.location.replace(url.href);
        }),
      ),
      // Rule W: a started sign-in and its failure report finish; only the user read stops.
      Effect.uninterruptible,
    );
  });
}

export async function requestHostedPopupOAuth({
  providerId,
  endpoints,
  auth,
  pendingPopup,
}: {
  providerId: OAuthProviderId;
  endpoints: { authUrl: string; publicOrigin: string };
  auth: Pick<AuthBackgroundRemoteInterface, "loginWithToken">;
  /** The Logic owns the open popup; a new sign-in or a closed page closes it. */
  pendingPopup: { current: Window | null };
}): Promise<AuthSuccessPayload> {
  const requestId = generateUUID();
  const url = new URL(endpoints.authUrl);
  url.searchParams.set("mode", "auth");
  url.searchParams.set("requestId", requestId);
  // The popup's page starts the sign-in on the hosted origin, whose
  // auth client then recognises the callback.
  url.searchParams.set(HOSTED_POPUP_OAUTH_PROVIDER_PARAM, providerId);
  const popupUrl = url.href;
  const popup = window.open(
    popupUrl,
    "memex-auth",
    "popup,width=520,height=720",
  );
  if (!popup) {
    throw new Error("Failed to open OAuth popup window");
  }
  pendingPopup.current = replaceHostedOAuthPopup({
    current: pendingPopup.current,
    next: popup,
  });
  const hostedOrigin = endpoints.publicOrigin;
  return new Promise<AuthSuccessPayload>((resolve, reject) => {
    let pollId: number | null = null;
    const cleanup = () => {
      window.removeEventListener("message", handleMessage);
      if (pollId != null) {
        window.clearInterval(pollId);
      }
      if (pendingPopup.current === popup) {
        pendingPopup.current = null;
      }
    };
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    const handleMessage = (event: MessageEvent) => {
      if (
        !isTrustedHostedOAuthTokenMessage({
          origin: event.origin,
          source: event.source,
          data: event.data,
          expectedOrigin: hostedOrigin,
          expectedSource: popup,
          expectedRequestId: requestId,
        })
      ) {
        return;
      }
      cleanup();
      void auth
        .loginWithToken(event.data.session)
        .then((result) => {
          popup.close();
          resolve(result);
        })
        .catch((error) => {
          reject(toError(error));
        });
    };
    window.addEventListener("message", handleMessage);
    pollId = window.setInterval(() => {
      if (!popup.closed) {
        return;
      }
      fail(new Error("OAuth popup closed before login completed"));
    }, HOSTED_OAUTH_POPUP_POLL_INTERVAL_MS);
  });
}
