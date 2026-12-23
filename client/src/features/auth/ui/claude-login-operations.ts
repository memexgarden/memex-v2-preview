import { Effect } from "effect";
import type {
  ClaudeLoginServiceInterface,
  ClaudeLoginStatus,
} from "@/features/auth/services/types";
import { formatAuthError } from "@/features/auth/utils/auth-form-errors";
import type { AuthPageLogicState, SubscriptionLoginRun } from "./logic-types";

export async function runClaudeLogin({
  service,
  run,
  getSignal,
  setState,
}: {
  service: ClaudeLoginServiceInterface;
  run: SubscriptionLoginRun;
  getSignal: () => AbortSignal;
  setState: (updates: Partial<AuthPageLogicState>) => void;
}): Promise<void> {
  const operation = ++run.operation;
  setState({
    claudePairing: { status: "pending" },
    claudeAuthorizationCode: "",
    submitCodeState: "pristine",
    submitCodeError: null,
    isLoading: true,
    pendingOAuthProvider: "claude",
    error: null,
  });
  const update = (status: ClaudeLoginStatus): Effect.Effect<void, unknown> => {
    if (operation !== run.operation) return Effect.void;
    setState({ claudePairing: status });
    if (status.status === "completed") {
      return service.complete();
    } else if (["failed", "expired", "cancelled"].includes(status.status)) {
      setState({
        isLoading: false,
        error: status.error || "Claude sign-in ended. Go back and try again.",
      });
    } else {
      run.pollTimer = setTimeout(() => {
        if (getSignal().aborted) return;
        void settle(service.getStatus());
      }, 2000);
    }
    return Effect.void;
  };
  const failed = (error: unknown) => {
    if (getSignal().aborted || operation !== run.operation) return;
    setState({
      claudePairing: { status: "failed" },
      isLoading: false,
      error: formatAuthError(error),
    });
  };
  const settle = (read: Effect.Effect<ClaudeLoginStatus, unknown>) =>
    Effect.runPromise(read.pipe(Effect.flatMap((status) => update(status))), {
      signal: getSignal(),
    }).catch(failed);
  await settle(
    Effect.tryPromise({
      try: () => service.start(),
      catch: (error) => error,
    }),
  );
}

export async function submitClaudeAuthorizationCode({
  getService,
  run,
  getSignal,
  getState,
  setState,
}: {
  getService: () => ClaudeLoginServiceInterface;
  run: Readonly<SubscriptionLoginRun>;
  getSignal: () => AbortSignal;
  getState: () => Readonly<AuthPageLogicState>;
  setState: (updates: Partial<AuthPageLogicState>) => void;
}): Promise<void> {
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
  const operation = run.operation;
  setState({
    submitCodeState: "running",
    submitCodeError: null,
    error: null,
  });
  try {
    await getService().submitCode(code);
    const currentPairing = getState().claudePairing;
    if (getSignal().aborted || operation !== run.operation || !currentPairing)
      return;
    setState({
      claudeAuthorizationCode: "",
      submitCodeState: "success",
      claudePairing: { ...currentPairing, codeSubmitted: true },
      error: null,
    });
  } catch (error) {
    if (getSignal().aborted || operation !== run.operation) return;
    setState({
      submitCodeState: "error",
      submitCodeError: formatAuthError(error),
      error: formatAuthError(error),
    });
  }
}
