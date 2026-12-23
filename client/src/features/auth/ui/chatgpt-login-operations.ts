import { Effect } from "effect";
import type {
  ChatgptLoginServiceInterface,
  ChatgptLoginStatus,
} from "@/features/auth/services/types";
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
  const update = (status: ChatgptLoginStatus): Effect.Effect<void, unknown> => {
    if (operation !== run.operation) return Effect.void;
    setState({ chatgptPairing: status });
    if (status.status === "completed") {
      return service.complete();
    } else if (["failed", "expired", "cancelled"].includes(status.status)) {
      setState({
        isLoading: false,
        error: status.error || "ChatGPT sign-in ended. Go back and try again.",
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
      chatgptPairing: { status: "failed" },
      isLoading: false,
      error: formatAuthError(error),
    });
  };
  const settle = (read: Effect.Effect<ChatgptLoginStatus, unknown>) =>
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
