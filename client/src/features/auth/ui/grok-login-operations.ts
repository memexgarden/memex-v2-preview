import { Effect } from "effect";
import type {
  GrokLoginServiceInterface,
  GrokLoginStatus,
} from "@/features/auth/services/types";
import { formatAuthError } from "@/features/auth/utils/auth-form-errors";
import type { AuthPageLogicState, SubscriptionLoginRun } from "./logic-types";

export async function runGrokLogin({
  service,
  run,
  getSignal,
  setState,
}: {
  service: GrokLoginServiceInterface;
  run: SubscriptionLoginRun;
  getSignal: () => AbortSignal;
  setState: (updates: Partial<AuthPageLogicState>) => void;
}): Promise<void> {
  const operation = ++run.operation;
  setState({
    grokPairing: { status: "pending" },
    isLoading: true,
    pendingOAuthProvider: "grok",
    error: null,
  });
  const update = (status: GrokLoginStatus): Effect.Effect<void, unknown> => {
    if (operation !== run.operation) return Effect.void;
    setState({ grokPairing: status });
    if (status.status === "completed") {
      return service.complete();
    } else if (["failed", "expired", "cancelled"].includes(status.status)) {
      setState({
        isLoading: false,
        error: status.error || "Grok sign-in ended. Go back and try again.",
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
      grokPairing: { status: "failed" },
      isLoading: false,
      error: formatAuthError(error),
    });
  };
  const settle = (read: Effect.Effect<GrokLoginStatus, unknown>) =>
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

export async function copyGrokCode({
  service,
  userCode,
  verificationUrl,
  setState,
}: {
  service: Pick<GrokLoginServiceInterface, "copyAndOpen">;
  userCode: string;
  verificationUrl: string;
  setState: (updates: Partial<AuthPageLogicState>) => void;
}): Promise<void> {
  try {
    await service.copyAndOpen(userCode, verificationUrl);
    setState({ error: null });
  } catch {
    const message =
      "The code could not be copied automatically. Select and copy the code above before continuing.";
    setState({ error: message });
    throw new Error(message);
  }
}
