import { Cause, Effect } from "effect";
import type {
  ClaudeLoginServiceInterface,
  ClaudeLoginStatus,
} from "@/features/auth/services/types";
import { formatAuthError } from "@/features/auth/utils/auth-form-errors";
import type { AuthPageLogicState } from "./logic-types";
import { followSubscriptionLogin } from "./subscription-login-operations";

export function runClaudeLogin({
  service,
  setState,
}: {
  service: ClaudeLoginServiceInterface;
  setState: (updates: Partial<AuthPageLogicState>) => void;
}): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    setState({
      claudePairing: { status: "pending" },
      claudeAuthorizationCode: "",
      submitCodeState: "pristine",
      submitCodeError: null,
      isLoading: true,
      pendingOAuthProvider: "claude",
      error: null,
    });
    return followSubscriptionLogin<ClaudeLoginStatus>({
      service,
      providerName: "Claude",
      getPairingUpdate: (status) => ({ claudePairing: status }),
      setState,
    });
  });
}

/** The code is sent once. After `signal` aborts, its result changes no card. */
export function submitClaudeAuthorizationCode({
  service,
  code,
  signal,
  getState,
  setState,
}: {
  service: Pick<ClaudeLoginServiceInterface, "submitCode">;
  code: string;
  signal: AbortSignal;
  getState: () => Readonly<AuthPageLogicState>;
  setState: (updates: Partial<AuthPageLogicState>) => void;
}): Effect.Effect<void, Error> {
  return Effect.gen(function* () {
    setState({ error: null });
    yield* service.submitCode(code);
    const { claudePairing } = getState();
    if (signal.aborted || !claudePairing) return;
    setState({
      claudeAuthorizationCode: "",
      claudePairing: { ...claudePairing, codeSubmitted: true },
    });
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        if (signal.aborted) return;
        setState({ error: formatAuthError(Cause.squash(cause)) });
      }),
    ),
    Effect.mapError((error) => new Error(formatAuthError(error))),
  );
}
