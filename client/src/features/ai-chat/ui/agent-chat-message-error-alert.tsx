import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/features/core/ui/coss/alert";
import { Button } from "@/features/core/ui/coss/button";
import { CircleAlertIcon } from "@/features/icons/ui";
import type { AIChatLogic } from "./ai-chat-logic";
import type { AIChatViewSourceSnapshot } from "./ai-chat-logic-types";
import { getShouldOfferUpgradeForInsufficientCreditsFor } from "../utils/ai-chat-model-access";

/** The warning under a response that ended with an error. */
export const AgentChatMessageErrorAlert = ({
  displayedError,
  errorCode,
  isAIChatReadOnly,
  logic,
  viewSource,
}: {
  displayedError: string | undefined;
  errorCode: string | undefined;
  isAIChatReadOnly: boolean;
  logic: AIChatLogic;
  viewSource: AIChatViewSourceSnapshot;
}) => (
  <Alert variant="warning">
    <CircleAlertIcon />
    <AlertTitle>Response interrupted</AlertTitle>
    <AlertDescription>{displayedError}</AlertDescription>
    {errorCode === "INSUFFICIENT_CREDITS" && !isAIChatReadOnly ? (
      <AlertAction>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            logic.modelSelection.requestProviderForInsufficientCredits()
          }
        >
          Add provider
        </Button>
        {getShouldOfferUpgradeForInsufficientCreditsFor(viewSource) ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void logic.modelSelection.requestUpgradeForInsufficientCredits()
            }
          >
            Upgrade
          </Button>
        ) : null}
      </AlertAction>
    ) : errorCode === "authentication_required" && !isAIChatReadOnly ? (
      <AlertAction>
        <Button
          variant="outline"
          size="sm"
          onClick={logic.modelSelection.requestProviderReconnect}
        >
          Reconnect
        </Button>
      </AlertAction>
    ) : null}
  </Alert>
);
