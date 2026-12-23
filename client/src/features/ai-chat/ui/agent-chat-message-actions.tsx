import { EditorCopyButton } from "@/features/ai-chat/ui/editor-copy";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { CheckIcon, FilePlus2Icon, PencilIcon } from "@/features/icons/ui";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { AIChatLogic } from "./ai-chat-logic";
import type { AIChatState } from "./ai-chat-logic-types";

/** The copy, edit and save as note buttons under a finished message. */
export const AgentChatMessageActions = ({
  msg,
  isUser,
  isAIChatReadOnly,
  isEditing,
  note,
  logic,
}: {
  msg: AIChatState["messages"][number];
  isUser: boolean;
  isAIChatReadOnly: boolean;
  isEditing: boolean;
  note: AIChatState["responseNotesByMessageId"][string] | undefined;
  logic: AIChatLogic;
}) => {
  const context = useUIContext();
  return (
    <div
      className={cn(
        "flex items-center gap-1 text-muted-foreground",
        isUser
          ? "pt-1 justify-end opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100"
          : "pt-2 justify-start",
      )}
    >
      <EditorCopyButton
        logger={context.services.logger}
        onCopy={(format) => logic.copyMessage(msg.id, format)}
      />
      {isUser ? (
        !isAIChatReadOnly && !isEditing ? (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Edit message"
            onClick={() => logic.setEditMode(String(msg.id), "edit")}
          >
            <PencilIcon />
          </Button>
        ) : null
      ) : !isAIChatReadOnly ? (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={note ? "Open note" : "Save as note"}
          title={note ? "Open note" : "Save as note"}
          onClick={() => logic.openOrCreateResponseNote(msg.id, note != null)}
        >
          {note ? <CheckIcon /> : <FilePlus2Icon />}
        </Button>
      ) : null}
    </div>
  );
};
