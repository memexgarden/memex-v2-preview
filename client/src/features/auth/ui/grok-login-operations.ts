import { Effect } from "effect";
import type {
  GrokLoginServiceInterface,
  GrokLoginStatus,
} from "@/features/auth/services/types";
import type { AuthPageLogicState } from "./logic-types";
import { followSubscriptionLogin } from "./subscription-login-operations";

export function runGrokLogin({
  service,
  setState,
}: {
  service: GrokLoginServiceInterface;
  setState: (updates: Partial<AuthPageLogicState>) => void;
}): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    setState({
      grokPairing: { status: "pending" },
      isLoading: true,
      pendingOAuthProvider: "grok",
      error: null,
    });
    return followSubscriptionLogin<GrokLoginStatus>({
      service,
      providerName: "Grok",
      getPairingUpdate: (status) => ({ grokPairing: status }),
      setState,
    });
  });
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
