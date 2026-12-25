import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { AuthBackgroundRemoteInterface } from "@/features/auth/logic/types";
import { getOAuthScopesForProvider } from "@/features/auth/utils/oauth-scopes";
import type { NativeAuthBridgeServiceInterface } from "@/features/auth/services/types";
import {
  MOBILE_OAUTH_REQUEST_MESSAGE_TYPE,
  type MobileOAuthBridgeResult,
} from "@app/common/features/auth/types";
import { toError } from "@/features/auth/utils/to-error";
import type { OAuthProviderId } from "@app/common/features/auth/services/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { PendingMobileOAuthRequest } from "./auth-page-logic-types";
import type { AuthSuccessPayload } from "./logic-types";
import { resolveMobileOAuthResult } from "./mobile-oauth-result";

/** The request that waits for the native app. The Logic owns it. */
type PendingRequest = { current: PendingMobileOAuthRequest | null };

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: toError });

/** Asks the native app to sign in. A newer request cancels one that waits. */
export function requestMobileOAuth({
  providerId,
  returnUrl,
  auth,
  nativeAuthBridge,
  pendingRequest,
  getSignal,
}: {
  providerId: OAuthProviderId;
  returnUrl: string;
  auth: Pick<
    AuthBackgroundRemoteInterface,
    "getCurrentAuthUser" | "refreshIdToken"
  >;
  nativeAuthBridge: NativeAuthBridgeServiceInterface;
  pendingRequest: PendingRequest;
  getSignal: () => AbortSignal;
}): Effect.Effect<AuthSuccessPayload, Error> {
  return Effect.gen(function* () {
    if (
      providerId !== "apple" &&
      providerId !== "google" &&
      providerId !== "twitter"
    ) {
      return yield* Effect.fail(
        new Error(`Unsupported mobile OAuth provider: ${providerId}`),
      );
    }
    const signal = getSignal();
    const requireOpenPage = Effect.suspend(() =>
      signal.aborted
        ? Effect.fail(new Error("Mobile sign-in was cancelled"))
        : Effect.void,
    );
    pendingRequest.current?.reject(new Error("OAuth request cancelled"));
    const currentUser = yield* call(() => auth.getCurrentAuthUser());
    yield* requireOpenPage;
    const linkSession = currentUser?.isAnonymous
      ? yield* call(() => auth.refreshIdToken())
      : undefined;
    yield* requireOpenPage;
    const requestId = generateUUID();
    return yield* Effect.callback<AuthSuccessPayload, Error>((resume) => {
      const reject = (error: Error) => resume(Effect.fail(error));
      pendingRequest.current = {
        requestId,
        providerId,
        resolve: (result) => resume(Effect.succeed(result)),
        reject,
      };
      const payload = JSON.stringify({
        type: MOBILE_OAUTH_REQUEST_MESSAGE_TYPE,
        provider: providerId,
        requestId,
        returnUrl,
        linkAccessToken: linkSession?.accessToken,
        scopes: getOAuthScopesForProvider(providerId),
      });
      void nativeAuthBridge
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- NativeAuthBridgeService.postMessage wraps ReactNativeWebView and takes no targetOrigin
        .postMessage(payload)
        .catch((error) => {
          if (pendingRequest.current?.requestId !== requestId) {
            return;
          }
          pendingRequest.current = null;
          reject(toError(error));
        });
    });
  });
}

export function handleMobileOAuthResult({
  event,
  auth,
  pendingRequest,
  getSignal,
  syncSession,
  onSuccess,
  onResumeFailure,
}: {
  event: Event;
  auth: Pick<
    AuthBackgroundRemoteInterface,
    "completeOAuthFromCallbackUrl" | "loginWithToken"
  >;
  pendingRequest: PendingRequest;
  getSignal: () => AbortSignal;
  syncSession: () => Effect.Effect<void, unknown>;
  onSuccess: (params: AuthSuccessPayload) => void;
  onResumeFailure: (cause: unknown) => void;
}): void {
  const detail = (event as CustomEvent<MobileOAuthBridgeResult>).detail;
  if (
    detail?.resumed &&
    detail.requestId === "" &&
    new URLSearchParams(window.location.search).get("resumeNativeOAuth") === "1"
  ) {
    const url = new URL(window.location.href);
    url.searchParams.delete("resumeNativeOAuth");
    window.history.replaceState(window.history.state, "", url.href);
    if (detail.challenge) {
      url.searchParams.set(
        "error_description",
        "Two-factor verification is required to sign in to this account.",
      );
      window.location.replace(url.href);
      return;
    }
    const signal = getSignal();
    void runBoundaryEffect(
      Effect.gen(function* () {
        const result = yield* call(() =>
          resolveMobileOAuthResult({ detail, auth }),
        );
        if (signal.aborted) return;
        yield* syncSession();
        if (signal.aborted) return;
        onSuccess({ isNewUser: result.isNewUser });
      }),
    ).catch(onResumeFailure);
    return;
  }
  const request = pendingRequest.current;
  if (
    !detail ||
    !request ||
    (detail.requestId !== request.requestId &&
      !(
        detail.requestId.length === 0 &&
        detail.provider === request.providerId &&
        detail.session
      ))
  ) {
    return;
  }
  pendingRequest.current = null;
  void runBoundaryEffect(
    Effect.gen(function* () {
      const result = yield* call(() =>
        resolveMobileOAuthResult({ detail, auth }),
      );
      yield* syncSession();
      request.resolve({ isNewUser: result.isNewUser });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => request.reject(toError(error))),
      ),
    ),
  );
}
