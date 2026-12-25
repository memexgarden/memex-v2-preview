import { Effect } from "effect";
import type { AuthBackgroundRemoteInterface } from "@/features/auth/logic/types";
import type {
  AuthSessionPayload,
  OAuthProviderId,
} from "@app/common/features/auth/services/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  isTrustedHostedOAuthTokenMessage,
  replaceHostedOAuthPopup,
} from "@/features/auth/ui/hosted-oauth-popup";
import { SIGN_IN_WINDOW_CLOSED } from "@/features/auth/utils/auth-form-errors";
import { toError } from "@/features/auth/utils/to-error";
import { readSessionUserId } from "@/features/core/utils/require-current-account";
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

export function requestHostedPopupOAuth({
  providerId,
  endpoints,
  auth,
  userId,
  isExtensionPage,
  pendingPopup,
}: {
  providerId: OAuthProviderId;
  endpoints: { authUrl: string; publicOrigin: string };
  auth: Pick<
    AuthBackgroundRemoteInterface,
    "loginWithToken" | "getCurrentAuthUser"
  >;
  /** The account that was signed in at the click. */
  userId: string | undefined;
  isExtensionPage: boolean;
  /** The Logic owns the open popup; a new sign-in or a closed page closes it. */
  pendingPopup: { current: Window | null };
}): Effect.Effect<AuthSuccessPayload, Error> {
  return Effect.gen(function* () {
    const requestId = generateUUID();
    const popup = yield* Effect.try({
      try: () => openHostedPopup({ providerId, requestId, endpoints }),
      catch: toError,
    });
    pendingPopup.current = replaceHostedOAuthPopup({
      current: pendingPopup.current,
      next: popup,
    });
    const session = yield* waitForPopupSession({
      popup,
      requestId,
      hostedOrigin: endpoints.publicOrigin,
    }).pipe(
      Effect.mapError((error) =>
        // Only the extension can still get the session, through its sign-in link.
        isExtensionPage
          ? Object.assign(
              new Error(
                "The sign-in did not finish. Finish it in its window, or try again.",
              ),
              { code: SIGN_IN_WINDOW_CLOSED },
            )
          : error,
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (pendingPopup.current === popup) pendingPopup.current = null;
        }),
      ),
    );
    // The sign-in link, or another account, can be there first. It stays.
    if (isExtensionPage) {
      const currentUserId = yield* readSessionUserId(auth).pipe(
        Effect.mapError(toError),
      );
      if (currentUserId !== userId) {
        popup.close();
        return { isNewUser: false };
      }
    }
    // Rule W: a received session is stored also when the page closes.
    const result = yield* Effect.uninterruptible(
      Effect.tryPromise({
        try: () => auth.loginWithToken(session),
        catch: toError,
      }),
    );
    popup.close();
    return result;
  });
}

function openHostedPopup({
  providerId,
  requestId,
  endpoints,
}: {
  providerId: OAuthProviderId;
  requestId: string;
  endpoints: { authUrl: string };
}): Window {
  const url = new URL(endpoints.authUrl);
  url.searchParams.set("mode", "auth");
  url.searchParams.set("requestId", requestId);
  // The popup's page starts the sign-in on the hosted origin, whose
  // auth client then recognises the callback.
  url.searchParams.set(HOSTED_POPUP_OAUTH_PROVIDER_PARAM, providerId);
  const popup = window.open(
    url.href,
    "memex-auth",
    "popup,width=520,height=720",
  );
  if (!popup) {
    throw new Error(
      "The browser blocked the sign-in window. Allow popups for Memex, then try again.",
    );
  }
  return popup;
}

/** Fails when the popup closes without a session. */
function waitForPopupSession({
  popup,
  requestId,
  hostedOrigin,
}: {
  popup: Window;
  requestId: string;
  hostedOrigin: string;
}): Effect.Effect<AuthSessionPayload, Error> {
  return Effect.callback((resume) => {
    const stop = () => {
      window.removeEventListener("message", handleMessage);
      window.clearInterval(pollId);
    };
    const handleMessage = (event: MessageEvent) => {
      const { origin, source, data } = event;
      if (
        isTrustedHostedOAuthTokenMessage({
          origin,
          source,
          data,
          expectedOrigin: hostedOrigin,
          expectedSource: popup,
          expectedRequestId: requestId,
        })
      ) {
        stop();
        resume(Effect.succeed(data.session));
      }
    };
    window.addEventListener("message", handleMessage);
    const pollId = window.setInterval(() => {
      if (!popup.closed) return;
      stop();
      resume(
        Effect.fail(new Error("The sign-in did not finish. Please try again.")),
      );
    }, HOSTED_OAUTH_POPUP_POLL_INTERVAL_MS);
    return Effect.sync(stop);
  });
}
