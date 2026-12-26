import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/features/core/ui/coss/alert";
import { Button } from "@/features/core/ui/coss/button";
import { CircleAlertIcon, PlusIcon, XIcon } from "@/features/icons/ui";

export const AgentChatThreadLoadError = ({
  message,
}: {
  message: string | null | undefined;
}) => (
  <div className={"p-4"}>
    <Alert data-testid={"thread-load-error-banner"} variant={"warning"}>
      <AlertTitle>Failed to load thread</AlertTitle>
      <AlertDescription className={"whitespace-pre-wrap break-words"}>
        {message}
      </AlertDescription>
    </Alert>
  </div>
);

export const AgentChatSendMessageError = ({
  message,
  inset,
  onDismiss,
}: {
  message: string | null | undefined;
  inset?: boolean;
  onDismiss: () => void;
}) => (
  <Alert
    data-testid={"ai-chat-send-error-banner"}
    variant={"error"}
    className={inset ? "m-4" : undefined}
  >
    <CircleAlertIcon />
    <AlertTitle>Could not send message</AlertTitle>
    <AlertDescription className={"whitespace-pre-wrap break-words"}>
      {message}
    </AlertDescription>
    <AlertAction>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Dismiss error"
        onClick={onDismiss}
      >
        <XIcon />
      </Button>
    </AlertAction>
  </Alert>
);

/** Stands above the composer, so its Stop button stays free. */
export const AgentChatStopError = ({
  onDismiss,
}: {
  onDismiss: () => void;
}) => (
  <Alert data-testid={"ai-chat-stop-error-banner"} variant={"error"}>
    <CircleAlertIcon />
    <AlertTitle>Could not stop the AI reply</AlertTitle>
    <AlertDescription>The reply is still running. Try again.</AlertDescription>
    <AlertAction>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Dismiss error"
        onClick={onDismiss}
      >
        <XIcon />
      </Button>
    </AlertAction>
  </Alert>
);

/** Shown when a chat that used an older AI runtime can only be read. */
export const AgentChatHistoryOnlyNotice = ({
  canStartNewChat,
  onStartNewChat,
}: {
  canStartNewChat: boolean;
  onStartNewChat: () => void;
}) => (
  <Alert className={"m-4"}>
    <AlertTitle>This chat is read-only</AlertTitle>
    <AlertDescription>
      This chat used an older AI runtime that is no longer available. Your
      messages are still here, but this conversation can’t be continued. Start a
      new chat to keep going.
    </AlertDescription>
    {canStartNewChat && (
      <AlertAction>
        <Button onClick={onStartNewChat} variant="outline" size="sm">
          <PlusIcon className="shrink-0" />
          {"New Chat"}
        </Button>
      </AlertAction>
    )}
  </Alert>
);
