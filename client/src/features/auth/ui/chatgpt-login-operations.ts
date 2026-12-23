import { Effect } from "effect";
import type {
  ChatgptLoginServiceInterface,
  ChatgptLoginStatus,
} from "@/features/auth/services/types";
import type { AuthPageLogicState } from "./logic-types";
import { followSubscriptionLogin } from "./subscription-login-operations";

export function runChatgptLogin({
  service,
  setState,
}: {
  service: ChatgptLoginServiceInterface;
  setState: (updates: Partial<AuthPageLogicState>) => void;
}): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    setState({
      chatgptPairing: { status: "pending" },
      isLoading: true,
      pendingOAuthProvider: "chatgpt",
      error: null,
    });
    return followSubscriptionLogin<ChatgptLoginStatus>({
      service,
      providerName: "ChatGPT",
      getPairingUpdate: (status) => ({ chatgptPairing: status }),
      setState,
    });
  });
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
