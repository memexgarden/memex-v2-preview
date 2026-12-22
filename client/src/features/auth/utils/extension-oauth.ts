import type {
  AuthSessionPayload,
  OAuthProviderId,
  OAuthRequestOptions,
} from "@app/common/features/auth/services/types";
import type { OffscreenAuthResponseMessage } from "../logic/types";
import {
  MEMEX_OFFSCREEN_AUTH_START,
  type OffscreenAuthStartResponse,
} from "../offscreen-messages";
import type { AuthBrowserWindow } from "../services/types";
import { isRecentlyCreatedAuthUser } from "./auth-user-checks";
import { getNewUserLandingUrl } from "./new-user-onboarding-url";
import type { AuthOperationContext } from "./operation-context";
import { redirectNewUser } from "./redirect-new-user";

type OAuthSignInContext = Pick<
  AuthOperationContext,
  | "auth"
  | "logger"
  | "userStorage"
  | "optionsScriptRpcClient"
  | "extensionBrowser"
  | "isWebApp"
  | "userInitialization"
  | "extensionOAuth"
>;

/**
 * Signs in through the provider's page in the offscreen document. The
 * promise ends when that page sends its result.
 */
export async function requestExtensionOAuth(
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
): Promise<{
  isNewUser?: boolean;
} | void> {
  const { extensionBrowser, logger, extensionOAuth } = context;
  extensionOAuth.start();
  context.setPendingOAuth({
    tabId: context.callingTabId ?? null,
    provider: provider,
  });
  const focusPopup = (win: AuthBrowserWindow) => {
    if (win.type === "popup") {
      extensionBrowser
        .updateWindow(win.id!, {
          focused: true,
          drawAttention: true,
        })
        .catch(() => {});
      extensionBrowser.removeWindowOpenedListener(focusPopup);
    }
  };

  if (extensionBrowser.hasWindowOpenedEvent()) {
    extensionBrowser.addWindowOpenedListener(focusPopup);
  }

  // Remove listener after 30 seconds if no popup appeared (safety cleanup)
  const timeoutId = setTimeout(() => {
    if (extensionBrowser.hasWindowOpenedEvent()) {
      extensionBrowser.removeWindowOpenedListener(focusPopup);
    }
  }, 30000);
  try {
    await createOffscreenDocument(context, provider, options);
  } catch (error) {
    logger.error("BACKGROUND: Error creating offscreen document", { error });
    clearTimeout(timeoutId);
    if (extensionBrowser.hasWindowOpenedEvent()) {
      extensionBrowser.removeWindowOpenedListener(focusPopup);
    }
    logger.error("Error creating offscreen document", {
      error,
    });
    context.setPendingOAuth({ tabId: null, provider: null });
    throw error;
  }
  // Null when the result came before the runtime confirmed the start.
  return extensionOAuth.pendingResult!;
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
        const tabId = getPendingOAuth().tabId ?? undefined;
        if (tabId == null) {
          return false;
        }
        const expectedProvider = getPendingOAuth().provider;
        context.setPendingOAuth({ tabId: null, provider: null });
        const provider = oauthMessage.provider ?? expectedProvider ?? "google";
        if (
          oauthMessage.type === "MEMEX_OFFSCREEN_AUTH_RESULT" &&
          oauthMessage.credential
        ) {
          loginWithOAuth(context, tabId, provider, oauthMessage.credential);
        } else {
          const error =
            "error" in oauthMessage
              ? oauthMessage.error
              : {
                  message: "Unknown error occurred",
                };
          if (oauthMessage.type === "MEMEX_OFFSCREEN_AUTH_ERROR") {
            error.message = "Invalid response message structure";
          }
          context
            .optionsScriptRpcClient({
              tabId,
            })
            .auth.handleOAuthError(provider, error);
          extensionOAuth.reject(new Error(error.message || "OAuth error"));
        }
        return false;
      }
    },
  );
}

async function loginWithOAuth(
  context: OAuthSignInContext,
  requestingTabId: number,
  providerId: OAuthProviderId,
  payload: AuthSessionPayload,
) {
  const { auth, userInitialization, userStorage, extensionOAuth } = context;
  try {
    const authUser = await auth.loginWithOAuth(providerId, payload);
    const isNewUser = isRecentlyCreatedAuthUser(authUser);
    await userInitialization.initializeOnce({
      userId: authUser.uid,
      accessToken: authUser.accessToken ?? undefined,
      providerId,
      providerToken: payload.providerToken,
    });
    const user = await userStorage.getUser(authUser.uid);
    if (!user) {
      throw new Error("Failed to get user");
    }
    await redirectNewUser(context, {
      isNewUser,
      tabId: requestingTabId,
      user,
    });
    await context
      .optionsScriptRpcClient({
        tabId: requestingTabId,
      })
      .auth.handleOAuthSuccess({
        newUserLandingUrl: isNewUser
          ? getNewUserLandingUrl({
              onboardingPath: user.onboardingPath,
            })
          : null,
      });
    extensionOAuth.resolve({
      isNewUser,
    });
  } catch (e) {
    extensionOAuth.reject(e instanceof Error ? e : new Error(String(e)));
  }
}

async function createOffscreenDocument(
  {
    extensionBrowser,
    webExtension,
  }: Pick<AuthOperationContext, "extensionBrowser" | "webExtension">,
  provider: OAuthProviderId,
  options?: OAuthRequestOptions,
): Promise<void> {
  await extensionBrowser.ensureOffscreenRuntime();
  const response =
    await webExtension.sendRuntimeMessage<OffscreenAuthStartResponse>({
      message: {
        type: MEMEX_OFFSCREEN_AUTH_START,
        provider,
        ...(options?.scopes
          ? {
              scopes: options.scopes,
            }
          : {}),
      },
    });
  if (response?.ok !== true) {
    throw new Error(
      response?.error ??
        "The extension authentication runtime did not respond.",
    );
  }
}
