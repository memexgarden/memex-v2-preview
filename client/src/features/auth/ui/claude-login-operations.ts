import { Effect } from "effect";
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
}): Effect.Effect<void> {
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

/** A cancel or a closed page interrupts the wait, not the submitted code. */
export function submitClaudeAuthorizationCode({
  service,
  getState,
  setState,
}: {
  service: Pick<ClaudeLoginServiceInterface, "submitCode">;
  getState: () => Readonly<AuthPageLogicState>;
  setState: (updates: Partial<AuthPageLogicState>) => void;
}): Effect.Effect<void> {
  return Effect.gen(function* () {
    const state = getState();
    const code = state.claudeAuthorizationCode.trim();
    const pairing = state.claudePairing;
    if (
      !code ||
      !pairing ||
      pairing.codeSubmitted ||
      state.submitCodeState === "running" ||
      state.submitCodeState === "success"
    ) {
      return;
    }
    setState({
      submitCodeState: "running",
      submitCodeError: null,
      error: null,
    });
    yield* service.submitCode(code);
    const currentPairing = getState().claudePairing;
    if (!currentPairing) return;
    setState({
      claudeAuthorizationCode: "",
      submitCodeState: "success",
      claudePairing: { ...currentPairing, codeSubmitted: true },
      error: null,
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        setState({
          submitCodeState: "error",
          submitCodeError: formatAuthError(error),
          error: formatAuthError(error),
        }),
      ),
    ),
  );
}
