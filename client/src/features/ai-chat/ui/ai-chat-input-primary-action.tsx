import { Button } from "@/features/core/ui/coss/button";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import {
  ArrowUpIcon,
  CheckIcon,
  CornerUpRightIcon,
  ListPlusIcon,
  SquareIcon,
} from "@/features/icons/ui";
import type {
  AIChatComposerLogic,
  AIChatComposerState,
} from "./ai-chat-composer-logic";
import type { AIChatInputProps } from "./ai-chat-input-props";

/**
 * The send button, or Stop while a reply streams. A hidden primary action
 * is left to the caller, which does not render this component for it.
 */
export const AIChatInputPrimaryAction = ({
  props,
  composerLogic,
  composerState,
}: {
  props: AIChatInputProps;
  composerLogic: AIChatComposerLogic;
  composerState: AIChatComposerState;
}) => {
  // Ported from T3 Code bb18f08c ComposerPrimaryActions.tsx: an empty
  // composer shows Stop while a reply streams. A draft then steers the
  // reply when it can take steering, and queues otherwise; Mod held
  // shows the other action (resolveComposerDispatchMode). Editing a
  // queued message, the button saves it.
  const isEditingQueuedFollowUp = props.editingQueuedFollowUpId != null;
  const sendsDuringRun =
    props.sendsDuringRun === true && !isEditingQueuedFollowUp;
  const isQueueingSend =
    sendsDuringRun &&
    (props.runCanSteer !== true || composerState.alternateModifierHeld);
  const sendLabel = isEditingQueuedFollowUp
    ? "Update queued message"
    : isQueueingSend
      ? "Queue message"
      : sendsDuringRun
        ? "Steer message"
        : (props.submitLabel ?? "Send");
  const sendTooltip = props.isModelLoading
    ? "Waiting for the model to load"
    : isEditingQueuedFollowUp
      ? sendLabel
      : sendsDuringRun
        ? props.runCanSteer === true
          ? `Click to steer, ${composerState.alternateModifierLabel}-click or ${composerState.alternateShortcutLabel} to queue`
          : sendLabel
        : "Enter to send · Shift+Enter for a new line";
  return props.isRunning ? (
    <LazyTooltip
      render={
        <Button
          onClick={() => void composerLogic.stop()}
          onPointerDown={(event) => event.preventDefault()}
          aria-label="Stop generating"
          disabled={composerState.stopState === "running"}
          variant="destructive"
          size="icon"
        />
      }
      side={"top"}
      content={
        composerState.stopState === "running" ? "Stopping…" : "Interrupt"
      }
    >
      <SquareIcon className="size-3.5 fill-current" />
    </LazyTooltip>
  ) : (
    <span className={"inline-flex items-center gap-2.5"}>
      {props.isActiveDraft === false ? (
        <Button variant="ghost" size="sm" onClick={props.onCancel}>
          Cancel
        </Button>
      ) : null}
      <LazyTooltip
        render={
          <Button
            onClick={(event) => composerLogic.submit(event)}
            aria-label={sendLabel}
            disabled={props.isModelLoading === true}
            variant="default"
            size="icon"
          >
            {isEditingQueuedFollowUp ? (
              <CheckIcon />
            ) : !sendsDuringRun ? (
              <ArrowUpIcon />
            ) : isQueueingSend ? (
              <ListPlusIcon />
            ) : (
              <CornerUpRightIcon />
            )}
          </Button>
        }
        side={"top"}
        content={sendTooltip}
      />
    </span>
  );
};
