import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  AuthSessionPayload,
  OAuthProviderId,
  OAuthRequestOptions,
} from "@app/common/features/auth/services/types";
import type { OffscreenAuthResponseMessage } from "../logic/types";
import {
  MEMEX_OFFSCREEN_AUTH_START,
  type OffscreenAuthStartResponse,
} from "./offscreen-messages";
import type { AuthBrowserWindow } from "../services/types";
import type { ExtensionOAuthRequest } from "./extension-oauth-request";
import { isRecentlyCreatedAuthUser } from "./auth-user-checks";
import { getNewUserLandingUrl } from "./new-user-onboarding-url";
import type { AuthOperationContext } from "./operation-context";
import { redirectNewUser } from "./redirect-new-user";
import { watchSignIn } from "./require-sign-in-account";

type OAuthSignInContext = Pick<
  AuthOperationContext,
  | "auth"
  | "authSession"
  | "logger"
  | "userStorage"
  | "optionsScriptRpcClient"
  | "extensionBrowser"
  | "isWebApp"
  | "userInitialization"
  | "extensionOAuth"
>;

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

const POPUP_WAIT_MS = 30_000;

/**
 * Signs in through the provider's page in the offscreen document. Ends when
 * that page sends its result, or when a newer request starts.
 */
export function requestExtensionOAuth(
  context: Pick<
    AuthOperationContext,
    | "logger"
    | "webExtension"
    | "extensionBrowser"
    | "extensionOAuth"
    | "callingTabId"
    | "setPendingOAuth"
  >,
  provider: OAuthProviderId,
  options?: OAuthRequestOptions,
): Effect.Effect<{ isNewUser?: boolean } | void, unknown> {
  const { extensionBrowser, logger, extensionOAuth } = context;
  return Effect.gen(function* () {
    const request = extensionOAuth.start();
    context.setPendingOAuth({
      tabId: context.callingTabId ?? null,
      provider,
    });
    // The wait for the popup ends with this request.
    yield* focusNextPopup(extensionBrowser).pipe(
      Effect.forkChild({ startImmediately: true }),
    );
    yield* createOffscreenDocument(context, {
      request,
      provider,
      options,
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          logger.error("BACKGROUND: Error creating offscreen document", {
            error,
          });
          logger.error("Error creating offscreen document", { error });
          if (request.isReplaced) return;
          context.setPendingOAuth({ tabId: null, provider: null });
        }),
      ),
    );
    return yield* call(() => request.result);
  });
}

/** Brings the first popup that opens to the front. */
function focusNextPopup(
  extensionBrowser: AuthOperationContext["extensionBrowser"],
): Effect.Effect<void> {
  if (!extensionBrowser.hasWindowOpenedEvent()) return Effect.void;
  return Effect.callback<void>((resume) => {
    const stop = () => extensionBrowser.removeWindowOpenedListener(focusPopup);
    const focusPopup = (win: AuthBrowserWindow) => {
      if (win.type !== "popup") return;
      stop();
      extensionBrowser
        .updateWindow(win.id!, { focused: true, drawAttention: true })
        .catch(() => {});
      resume(Effect.void);
    };
    extensionBrowser.addWindowOpenedListener(focusPopup);
    return Effect.sync(stop);
  }).pipe(Effect.timeoutOption(POPUP_WAIT_MS), Effect.asVoid);
}

/** Takes the results of the offscreen document; returns the unsubscribe. */
export function listenForExtensionOAuthResults(
  context: OAuthSignInContext &
    Pick<
      AuthOperationContext,
      "webExtension" | "getPendingOAuth" | "setPendingOAuth"
    >,
): () => void {
  const { webExtension, logger, extensionOAuth, getPendingOAuth } = context;
  return webExtension.addRuntimeMessageListener(
    (message: OffscreenAuthResponseMessage) => {
      if (
        message?.type === "MEMEX_OFFSCREEN_AUTH_RESULT" ||
        message?.type === "MEMEX_OFFSCREEN_AUTH_ERROR"
      ) {
        const oauthMessage = message;
        if (getPendingOAuth().provider === null) {
          logger.error("Received OAuth result but no pending request");
          return false;
        }
        const request = extensionOAuth.currentRequest;
        // A late result of an earlier request does not answer the newer one.
        if (request?.id !== oauthMessage.requestId) return false;
        if (
          getPendingOAuth().provider &&
          oauthMessage.provider !== getPendingOAuth().provider
        ) {
          logger.warn(
            "Received offscreen auth message for unexpected provider",
            {
              provider: oauthMessage.provider,
              expectedProvider: getPendingOAuth().provider,
            },
          );
        }
        const { tabId } = getPendingOAuth();
        const expectedProvider = getPendingOAuth().provider;
        context.setPendingOAuth({ tabId: null, provider: null });
        const provider = oauthMessage.provider ?? expectedProvider ?? "google";
        if (
          oauthMessage.type === "MEMEX_OFFSCREEN_AUTH_RESULT" &&
          oauthMessage.credential
        ) {
          void runBoundaryEffect(
            loginWithOAuth(context, {
              request,
              tabId,
              providerId: provider,
              payload: oauthMessage.credential,
            }),
          );
        } else {
          const error =
            "error" in oauthMessage ? oauthMessage.error : { message: null };
          if (tabId != null) {
            void context
              .optionsScriptRpcClient({ tabId })
              .auth.handleOAuthError(provider, error)
              .catch((cause: unknown) =>
                logger.error("Failed to send an OAuth error to its tab", {
                  error: cause,
                }),
              );
          }
          request.reject(
            new Error(
              error.message || "The sign-in did not finish. Please try again.",
            ),
          );
        }
        return false;
      }
    },
  );
}

/**
 * Signs in with the result of the provider's page and answers the request. A
 * newer request, another account or a sign-out ends it before the next step.
 */
function loginWithOAuth(
  context: OAuthSignInContext,
  {
    request,
    tabId,
    providerId,
    payload,
  }: {
    request: ExtensionOAuthRequest;
    /** Null for a page outside a tab, which gets only the answer. */
    tabId: number | null;
    providerId: OAuthProviderId;
    payload: AuthSessionPayload;
  },
): Effect.Effect<void> {
  const { auth, authSession, userInitialization, userStorage } = context;
  return Effect.gen(function* () {
    const requireAccountOf = watchSignIn(authSession);
    const authUser = yield* call(() =>
      auth.loginWithOAuth(providerId, payload),
    );
    const requireSameAccount = requireAccountOf(authUser.uid);
    const requireCurrent = Effect.suspend(() =>
      request.isReplaced
        ? Effect.fail(new Error("OAuth request cancelled"))
        : requireSameAccount,
    );
    const isNewUser = isRecentlyCreatedAuthUser(authUser);
    yield* call(() =>
      userInitialization.initializeOnce({
        userId: authUser.uid,
        accessToken: authUser.accessToken ?? undefined,
        providerId,
        providerToken: payload.providerToken,
      }),
    );
    yield* requireCurrent;
    const user = yield* call(() => userStorage.getUser(authUser.uid));
    yield* requireCurrent;
    if (!user) {
      return yield* Effect.fail(new Error("Failed to get user"));
    }
    yield* call(() =>
      redirectNewUser(context, {
        isNewUser,
        tabId: tabId ?? undefined,
        user,
      }),
    );
    yield* requireCurrent;
    if (tabId != null) {
      yield* call(() =>
        context.optionsScriptRpcClient({ tabId }).auth.handleOAuthSuccess({
          newUserLandingUrl: isNewUser
            ? getNewUserLandingUrl({ onboardingPath: user.onboardingPath })
            : null,
        }),
      );
    }
    request.resolve({ isNewUser });
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        request.reject(
          error instanceof Error ? error : new Error(String(error)),
        ),
      ),
    ),
  );
}

function createOffscreenDocument(
  {
    extensionBrowser,
    webExtension,
  }: Pick<AuthOperationContext, "extensionBrowser" | "webExtension">,
  {
    request,
    provider,
    options,
  }: {
    request: ExtensionOAuthRequest;
    provider: OAuthProviderId;
    options?: OAuthRequestOptions;
  },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    yield* call(() => extensionBrowser.ensureOffscreenRuntime());
    // The offscreen document has one page. Do not close that of a newer request.
    if (request.isReplaced) return;
    const response = yield* call(() =>
      webExtension.sendRuntimeMessage<OffscreenAuthStartResponse>({
        message: {
          type: MEMEX_OFFSCREEN_AUTH_START,
          requestId: request.id,
          provider,
          ...(options?.scopes ? { scopes: options.scopes } : {}),
        },
      }),
    );
    if (response?.ok !== true) {
      return yield* Effect.fail(
        new Error(
          response?.error ??
            "The extension authentication runtime did not respond.",
        ),
      );
    }
  });
}
