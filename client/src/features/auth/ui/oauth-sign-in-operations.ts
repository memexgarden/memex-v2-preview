import { Effect } from "effect";
import type { OAuthProviderId } from "@app/common/features/auth/services/types";
import type {
  ChatgptLoginServiceInterface,
  ClaudeLoginServiceInterface,
  GrokLoginServiceInterface,
} from "@/features/auth/services/types";
import {
  formatAuthError,
  SIGN_IN_WINDOW_CLOSED,
  type AuthError,
} from "@/features/auth/utils/auth-form-errors";
import { captureLoginHashInFrame } from "@/features/auth/utils/capture-login-hash-in-frame";
import type { ConfirmationRequest } from "@/features/core/ui/components/confirmation-dialog/confirmation-dialog-plugin";
import type { SubscriptionLoginProvider } from "@/features/auth/utils/subscription-login-provider";
import type {
  AuthPageLogicDependencies,
  AuthPageLogicState,
  AuthSuccessPayload,
} from "./logic-types";

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

const LEAVE_GUEST_QUESTION: ConfirmationRequest = {
  title: "Continue without your guest notes?",
  description:
    "Your guest notes do not move to the account that you sign in to. After the sign-in, you cannot open them again. To keep them, cancel and sign up with your email address.",
  confirmLabel: "Continue",
};

type SetState = (updates: Partial<AuthPageLogicState>) => void;
type FormInputs = Pick<
  AuthPageLogicDependencies,
  | "authService"
  | "oauthMode"
  | "providerLeavesGuest"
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
export function startSubscriptionLoginInFrame({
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
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    loginFrame.current?.abort();
    const frame = new AbortController();
    loginFrame.current = frame;
    const pageSignal = getSignal();
    const hasEnded = () => pageSignal.aborted || frame.signal.aborted;
    setSubscriptionPairingPending({ providerId, isPending: true, setState });
    setState({
      isLoading: true,
      pendingOAuthProvider: providerId,
      error: null,
    });
    const didStart = yield* Effect.gen(function* () {
      const hash = yield* captureLoginHashInFrame({
        url: loginUrl,
        hashKey: `${providerId}_login`,
        signal: frame.signal,
      });
      if (hasEnded()) return false;
      yield* Effect.try({
        try: () =>
          getSubscriptionLoginService(getInputs(), providerId)!.resume(hash),
        catch: (error) => error,
      });
      return true;
    }).pipe(
      Effect.catch((error) =>
        Effect.suspend(() => {
          if (hasEnded()) return Effect.succeed(false);
          setSubscriptionPairingPending({
            providerId,
            isPending: false,
            setState,
          });
          setState({
            isLoading: false,
            pendingOAuthProvider: null,
            error: formatAuthError(error),
          });
          return Effect.fail(error);
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (loginFrame.current === frame) loginFrame.current = null;
        }),
      ),
    );
    if (didStart) resumeLogin(providerId);
  });
}

/** Rule W: a started sign-in and its result finish also when the page closes. */
export function performOAuthSignIn({
  providerId,
  signal,
  getInputs,
  setState,
  confirmLeavingGuest,
  startLoginInFrame,
  setSuccessAndClose,
  onWindowClosed,
}: {
  providerId: OAuthProviderId;
  signal: AbortSignal;
  getInputs: () => FormInputs;
  setState: SetState;
  /** Asks a guest, whose notes a provider sign-in can leave behind. */
  confirmLeavingGuest?: (question: ConfirmationRequest) => Promise<boolean>;
  startLoginInFrame: (
    providerId: SubscriptionLoginProvider,
    loginUrl: string,
  ) => Effect.Effect<void, unknown>;
  setSuccessAndClose: (params?: AuthSuccessPayload) => void;
  onWindowClosed: (message: string) => void;
}): Effect.Effect<void, Error> {
  let shouldKeepPendingOAuthState = false;
  return Effect.gen(function* () {
    setState({
      pendingOAuthProvider: providerId,
      error: null,
    });
    if (confirmLeavingGuest && getInputs().providerLeavesGuest) {
      const isConfirmed = yield* call(() =>
        confirmLeavingGuest(LEAVE_GUEST_QUESTION),
      );
      if (!isConfirmed || signal.aborted) return;
      setState({ isLeavingGuest: true });
    }
    if (
      providerId === "chatgpt" ||
      providerId === "claude" ||
      providerId === "grok"
    ) {
      const { authService } = getInputs();
      const loginUrl = getSubscriptionLoginService(getInputs(), providerId)
        ? yield* call(async () =>
            authService.getSubscriptionLoginUrl?.(providerId),
          )
        : null;
      if (loginUrl) {
        // The pairing card owns the loading state from here on.
        shouldKeepPendingOAuthState = true;
        return yield* startLoginInFrame(providerId, loginUrl);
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
        return yield* Effect.fail(new Error("Missing mobile OAuth bridge"));
      }
      if (signal.aborted) return;
      const result = yield* call(() =>
        mobileOAuthBridge.requestOAuth(providerId),
      );
      yield* call(async () => setSuccessAndClose(result ?? undefined));
      return;
    }

    if (signal.aborted) return;
    const result = yield* call(() =>
      getInputs().authService.signInWithOAuth(providerId),
    );
    if (!result) {
      // Keep the clicked button pending until the browser leaves the page.
      shouldKeepPendingOAuthState = true;
      setState({ isLoading: true });
      return;
    }
    yield* call(async () => setSuccessAndClose(result));
  }).pipe(
    // The person is still the guest, who can sign up to keep the notes.
    Effect.tapError(() =>
      Effect.sync(() => setState({ isLeavingGuest: false })),
    ),
    Effect.catch((error) =>
      (error as AuthError).code ===
      "auth/account-exists-with-different-credential"
        ? explainAccountConflict(error as AuthError, getInputs().authService)
        : Effect.fail(error),
    ),
    Effect.catch((error) =>
      (error as AuthError).code === SIGN_IN_WINDOW_CLOSED
        ? Effect.sync(() => onWindowClosed(formatAuthError(error)))
        : Effect.fail(error),
    ),
    Effect.mapError((error) => new Error(formatAuthError(error))),
    Effect.tapError(({ message }) =>
      Effect.sync(() => setState({ error: message, isLoading: false })),
    ),
    Effect.ensuring(
      Effect.sync(() => {
        if (shouldKeepPendingOAuthState) return;
        setState({
          isLoading: false,
          pendingOAuthProvider: null,
        });
      }),
    ),
    Effect.uninterruptible,
  );
}

/** Fails with the sign-in methods that the account has. */
function explainAccountConflict(
  error: AuthError,
  authService: Pick<FormInputs["authService"], "fetchSignInMethodsForEmail">,
): Effect.Effect<never, unknown> {
  return Effect.gen(function* () {
    const errorWithCustomData = error as { customData?: { email?: string } };
    const email = errorWithCustomData.customData?.email;

    if (!email) {
      return yield* Effect.fail(
        new Error(
          "This account is already registered with a different sign-in method. Please use the original sign-in method.",
        ),
      );
    }

    const signInMethods = yield* call(() =>
      authService.fetchSignInMethodsForEmail(email),
    );

    if (signInMethods.length === 0) {
      return yield* Effect.fail(
        new Error(
          "Unable to determine existing sign-in methods for this account.",
        ),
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

    return yield* Effect.fail(
      new Error(
        `An account with this email already exists using: ${methodNames}. Please sign in with that method first, then you can link additional sign-in methods in your account settings.`,
      ),
    );
  });
}
