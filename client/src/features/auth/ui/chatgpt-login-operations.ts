import type {
  ChatgptLoginServiceInterface,
  ChatgptLoginStatus,
} from "@/features/auth/services/chatgpt-login-types";
import { formatAuthError } from "@/features/auth/utils/auth-form-errors";
import type { AuthPageLogicState, SubscriptionLoginRun } from "./logic-types";

export async function runChatgptLogin({
  service,
  run,
  getSignal,
  setState,
}: {
  service: ChatgptLoginServiceInterface;
  run: SubscriptionLoginRun;
  getSignal: () => AbortSignal;
  setState: (updates: Partial<AuthPageLogicState>) => void;
}): Promise<void> {
  const operation = ++run.operation;
  setState({
    chatgptPairing: { status: "pending" },
    isLoading: true,
    pendingOAuthProvider: "chatgpt",
    error: null,
  });
  const update = async (status: ChatgptLoginStatus): Promise<void> => {
    if (operation !== run.operation) return;
    setState({ chatgptPairing: status });
    if (status.status === "completed") {
      await service.complete();
    } else if (["failed", "expired", "cancelled"].includes(status.status)) {
      setState({
        isLoading: false,
        error: status.error || "ChatGPT sign-in ended. Go back and try again.",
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
      chatgptPairing: { status: "failed" },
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

export async function copyChatgptCode({
  service,
  userCode,
  verificationUrl,
  setState,
}: {
  service: Pick<ChatgptLoginServiceInterface, "copyAndOpen">;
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
