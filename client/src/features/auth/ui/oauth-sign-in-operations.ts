import type { OAuthProviderId } from "@app/common/features/auth/services/types";
import type { ChatgptLoginServiceInterface } from "@/features/auth/services/chatgpt-login-types";
import type { ClaudeLoginServiceInterface } from "@/features/auth/services/claude-login-types";
import type { GrokLoginServiceInterface } from "@/features/auth/services/grok-login-types";
import {
  formatAuthError,
  type AuthError,
} from "@/features/auth/utils/auth-form-errors";
import { captureLoginHashInFrame } from "@/features/auth/utils/capture-login-hash-in-frame";
import type { SubscriptionLoginProvider } from "@/features/auth/utils/subscription-login-provider";
import type { AuthSuccessPayload } from "./logic";
import type {
  AuthPageLogicDependencies,
  AuthPageLogicState,
} from "./logic-types";

type SetState = (updates: Partial<AuthPageLogicState>) => void;
type FormInputs = Pick<
  AuthPageLogicDependencies,
  | "authService"
  | "oauthMode"
  | "mobileOAuthBridge"
  | "chatgptLogin"
  | "claudeLogin"
  | "grokLogin"
>;

function getSubscriptionLoginService(
  inputs: Pick<FormInputs, "chatgptLogin" | "claudeLogin" | "grokLogin">,
  providerId: SubscriptionLoginProvider,
):
  | ChatgptLoginServiceInterface
  | ClaudeLoginServiceInterface
  | GrokLoginServiceInterface
  | undefined {
  return providerId === "chatgpt"
    ? inputs.chatgptLogin
    : providerId === "claude"
      ? inputs.claudeLogin
      : inputs.grokLogin;
}

function setSubscriptionPairingPending({
  providerId,
  isPending,
  setState,
}: {
  providerId: SubscriptionLoginProvider;
  isPending: boolean;
  setState: SetState;
}) {
  const pairing = isPending ? { status: "pending" as const } : null;
  if (providerId === "chatgpt") setState({ chatgptPairing: pairing });
  else if (providerId === "claude") setState({ claudePairing: pairing });
  else setState({ grokPairing: pairing });
}

/**
 * Shows the provider's pairing card at once and runs the authorize
 * redirects in a hidden frame, so the page never reloads between the
 * click and the sign-in code.
 */
export async function startSubscriptionLoginInFrame({
  providerId,
  loginUrl,
  loginFrame,
  getSignal,
  getInputs,
  setState,
  resumeLogin,
}: {
  providerId: SubscriptionLoginProvider;
  loginUrl: string;
  /** The Logic owns the frame that runs now; a new sign-in or a cancel stops it. */
  loginFrame: { current: AbortController | null };
  getSignal: () => AbortSignal;
  getInputs: () => Pick<
    FormInputs,
    "chatgptLogin" | "claudeLogin" | "grokLogin"
  >;
  setState: SetState;
  resumeLogin: (providerId: SubscriptionLoginProvider) => void;
}): Promise<void> {
  loginFrame.current?.abort();
  const frame = new AbortController();
  loginFrame.current = frame;
  setSubscriptionPairingPending({ providerId, isPending: true, setState });
  setState({
    isLoading: true,
    pendingOAuthProvider: providerId,
    error: null,
  });
  try {
    const hash = await captureLoginHashInFrame({
      url: loginUrl,
      hashKey: `${providerId}_login`,
      signal: frame.signal,
    });
    if (getSignal().aborted || frame.signal.aborted) return;
    getSubscriptionLoginService(getInputs(), providerId)!.resume(hash);
  } catch (error) {
    if (getSignal().aborted || frame.signal.aborted) return;
    setSubscriptionPairingPending({ providerId, isPending: false, setState });
    setState({
      isLoading: false,
      pendingOAuthProvider: null,
      error: formatAuthError(error),
    });
    throw error;
  } finally {
    if (loginFrame.current === frame) {
      loginFrame.current = null;
    }
  }
  resumeLogin(providerId);
}

export async function performOAuthSignIn({
  providerId,
  signal,
  getInputs,
  setState,
  startLoginInFrame,
  setSuccessAndClose,
}: {
  providerId: OAuthProviderId;
  signal: AbortSignal;
  getInputs: () => FormInputs;
  setState: SetState;
  startLoginInFrame: (
    providerId: SubscriptionLoginProvider,
    loginUrl: string,
  ) => Promise<void>;
  setSuccessAndClose: (params?: AuthSuccessPayload) => void;
}): Promise<void> {
  let shouldKeepPendingOAuthState = false;

  setState({
    pendingOAuthProvider: providerId,
    error: null,
  });
  try {
    if (
      providerId === "chatgpt" ||
      providerId === "claude" ||
      providerId === "grok"
    ) {
      const loginUrl = getSubscriptionLoginService(getInputs(), providerId)
        ? await getInputs().authService.getSubscriptionLoginUrl?.(providerId)
        : null;
      if (loginUrl) {
        // The pairing card owns the loading state from here on.
        shouldKeepPendingOAuthState = true;
        await startLoginInFrame(providerId, loginUrl);
        return;
      }
    }
    if (
      getInputs().oauthMode === "mobile-bridge" &&
      (providerId === "apple" ||
        providerId === "google" ||
        providerId === "twitter")
    ) {
      const { mobileOAuthBridge } = getInputs();
      if (!mobileOAuthBridge) {
        throw new Error("Missing mobile OAuth bridge");
      }
      if (signal.aborted) return;
      const result = await mobileOAuthBridge.requestOAuth(providerId);
      setSuccessAndClose(result ?? undefined);
      return;
    }

    if (signal.aborted) return;
    const result = await getInputs().authService.signInWithOAuth(providerId);
    if (!result) {
      // Keep the clicked button pending until the browser leaves the page.
      shouldKeepPendingOAuthState = true;
      setState({ isLoading: true });
      return;
    }
    setSuccessAndClose(result);
  } catch (error) {
    const authError = error as AuthError;
    if (authError.code === "auth/account-exists-with-different-credential") {
      try {
        await handleAccountLinking(authError, getInputs().authService);
      } catch (linkingError) {
        setState({
          error: formatAuthError(linkingError),
          isLoading: false,
        });
        throw new Error(formatAuthError(linkingError));
      }
    } else {
      setState({
        error: formatAuthError(error),
        isLoading: false,
      });
      throw new Error(formatAuthError(error));
    }
  } finally {
    if (!shouldKeepPendingOAuthState) {
      setState({
        isLoading: false,
        pendingOAuthProvider: null,
      });
    }
  }
}

async function handleAccountLinking(
  error: AuthError,
  authService: Pick<FormInputs["authService"], "fetchSignInMethodsForEmail">,
) {
  const errorWithCustomData = error as { customData?: { email?: string } };
  const email = errorWithCustomData.customData?.email;

  if (!email) {
    throw new Error(
      "This account is already registered with a different sign-in method. Please use the original sign-in method.",
    );
  }

  const signInMethods = await authService.fetchSignInMethodsForEmail(email);

  if (signInMethods.length === 0) {
    throw new Error(
      "Unable to determine existing sign-in methods for this account.",
    );
  }

  const methodNames = signInMethods
    .map((method) => {
      if (method === "apple.com") return "Apple";
      if (method === "google.com") return "Google";
      if (method === "twitter.com") return "Twitter";
      if (method === "facebook.com") return "Facebook";
      if (method === "github.com") return "GitHub";
      if (method === "password") return "Email/Password";
      return method;
    })
    .join(", ");

  throw new Error(
    `An account with this email already exists using: ${methodNames}. Please sign in with that method first, then you can link additional sign-in methods in your account settings.`,
  );
}
