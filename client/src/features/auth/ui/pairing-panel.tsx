import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { Button } from "@/features/core/ui/coss/button";
import { Input } from "@/features/core/ui/coss/input";
import { Spinner } from "@/features/core/ui/coss/spinner";
import type { AuthPageLogic } from "./logic";

/** The card of the ChatGPT, Claude or Grok login that runs now. */
export function PairingPanel({ logic }: { logic: AuthPageLogic }) {
  const state = useLogicState(logic);

  if (state.chatgptPairing) {
    return (
      <>
        {state.chatgptPairing.userCode ? (
          <>
            <strong className="py-4 text-center font-mono text-3xl tracking-widest">
              {state.chatgptPairing.userCode}
            </strong>
            <Button
              onClick={logic.copyChatgptCodeAndOpen}
              disabled={
                !state.chatgptPairing.verificationUrl ||
                state.chatgptPairing.status === "completed"
              }
              variant="default"
            >
              {"Copy code & open ChatGPT"}
            </Button>
          </>
        ) : ["pending", "waiting_for_user", "completed"].includes(
            state.chatgptPairing.status,
          ) ? (
          <>
            <div role="status" className="flex w-full justify-center">
              <Spinner role="status" aria-label="Loading" />
            </div>
          </>
        ) : null}
        <Button onClick={logic.cancelChatgptLogin} variant="outline">
          {"Back to sign-in"}
        </Button>
      </>
    );
  }
  if (state.claudePairing) {
    return (
      <>
        {state.claudePairing.verificationUrl &&
        !state.claudePairing.codeSubmitted &&
        state.submitCodeState !== "success" ? (
          <>
            <div className="text-base font-semibold">Step 1</div>
            <Button onClick={logic.openClaudeLogin} variant="default">
              {"Open Claude"}
            </Button>
            <div className="mt-4 text-base font-semibold">Step 2</div>
            <Input
              type="text"
              placeholder="Paste code from Claude"
              className="mb-4"
              aria-label="Claude authorization code"
              value={state.claudeAuthorizationCode}
              disabled={state.submitCodeState === "running"}
              onChange={(event) =>
                logic.setClaudeAuthorizationCode(event.target.value)
              }
              onKeyDown={(event) => {
                event.stopPropagation();
                event.nativeEvent.stopImmediatePropagation();
              }}
              onKeyUp={(event) => {
                event.stopPropagation();
                event.nativeEvent.stopImmediatePropagation();
              }}
              onKeyPress={(event) => {
                event.stopPropagation();
                event.nativeEvent.stopImmediatePropagation();
              }}
              onClick={(event) => event.stopPropagation()}
            />
            {state.claudeAuthorizationCode.trim() && (
              <Button
                onClick={logic.submitClaudeAuthorizationCode}
                loading={state.submitCodeState === "running"}
                disabled={
                  !state.claudeAuthorizationCode.trim() ||
                  state.submitCodeState === "running"
                }
                variant="default"
              >
                {state.submitCodeState === "running"
                  ? "Confirming…"
                  : "Continue"}
              </Button>
            )}
          </>
        ) : ["pending", "waiting_for_user", "completed"].includes(
            state.claudePairing.status,
          ) ? (
          <>
            <div role="status" className="flex w-full justify-center">
              <Spinner role="status" aria-label="Loading" />
            </div>
          </>
        ) : null}
        <Button onClick={logic.cancelClaudeLogin} variant="outline">
          {"Back to sign-in"}
        </Button>
      </>
    );
  }
  if (state.grokPairing) {
    return (
      <>
        {state.grokPairing.userCode ? (
          <>
            <strong className="py-4 text-center font-mono text-3xl tracking-widest">
              {state.grokPairing.userCode}
            </strong>
            <Button
              onClick={logic.copyGrokCodeAndOpen}
              disabled={
                !state.grokPairing.verificationUrl ||
                state.grokPairing.status === "completed"
              }
              variant="default"
            >
              {"Copy code & open Grok"}
            </Button>
          </>
        ) : ["pending", "waiting_for_user", "completed"].includes(
            state.grokPairing.status,
          ) ? (
          <>
            <div role="status" className="flex w-full justify-center">
              <Spinner role="status" aria-label="Loading" />
            </div>
          </>
        ) : null}
        <Button onClick={logic.cancelGrokLogin} variant="outline">
          {"Back to sign-in"}
        </Button>
      </>
    );
  }
  return null;
}
