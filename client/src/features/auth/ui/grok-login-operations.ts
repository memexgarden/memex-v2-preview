import type {
  GrokLoginServiceInterface,
  GrokLoginStatus,
} from "@/features/auth/services/grok-login-types";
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
  const update = async (status: GrokLoginStatus): Promise<void> => {
    if (operation !== run.operation) return;
    setState({ grokPairing: status });
    if (status.status === "completed") {
      await service.complete();
    } else if (["failed", "expired", "cancelled"].includes(status.status)) {
      setState({
        isLoading: false,
        error: status.error || "Grok sign-in ended. Go back and try again.",
      });
    } else {
      run.pollTimer = setTimeout(() => {
        if (getSignal().aborted) return;
        void service.getStatus().then(update).catch(failed);
      }, 2000);
    }
  };
  const failed = (error: unknown) => {
    if (getSignal().aborted || operation !== run.operation) return;
    setState({
      grokPairing: { status: "failed" },
      isLoading: false,
      error: formatAuthError(error),
    });
  };
  try {
    await update(await service.start());
  } catch (error) {
    failed(error);
  }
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
