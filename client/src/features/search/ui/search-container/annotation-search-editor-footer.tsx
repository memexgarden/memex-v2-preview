import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { Button } from "@/features/core/ui/coss/button";
import { ComposerActionGroup } from "@/features/core/ui/coss/composer";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { MemexEditorRef } from "@/features/editor/types";
import { CheckIcon, XIcon } from "@/features/icons";
import { KeyDisplay } from "@/features/keyboard-shortcuts/ui/key-display";
import { AnnotationVoiceInput } from "@/features/voice-input/ui/annotation-voice-input";
import type { RefObject } from "react";

export const AnnotationSearchEditorFooter = ({
  editorRef,
  onCancel,
  onSave,
}: {
  editorRef: RefObject<MemexEditorRef | null>;
  onCancel: () => void;
  onSave: () => void;
}) => {
  return (
    <AnnotationVoiceInput editorRef={editorRef}>
      <ComposerActionGroup align="end">
        <LazyTooltip
          render={
            <Button
              onClick={onCancel}
              size="icon-sm"
              variant="ghost"
              aria-label="Cancel Edit"
            >
              <XIcon className="shrink-0" />
            </Button>
          }
          side="top"
          sideOffset={4}
          content="Cancel Edit"
        />
        <LazyTooltip
          render={
            <Button
              onClick={onSave}
              size="icon"
              variant="default"
              aria-label="Save note"
            >
              <CheckIcon className="shrink-0" />
            </Button>
          }
          side="top"
          sideOffset={4}
          content={<SaveAnnotationTooltip />}
        />
      </ComposerActionGroup>
    </AnnotationVoiceInput>
  );
};
const SaveAnnotationTooltip = () => (
  <div
    className={cn(
      "flex",
      "w-max",
      "flex-col",
      "gap-1.5",
      "whitespace-nowrap",
      undefined,
    )}
  >
    <span className={cn("flex", "items-center", "gap-1.5", undefined)}>
      <KeyDisplay keys={["cmd", "Enter"]} />
      <span>to save</span>
    </span>
    <span className={cn("flex", "items-center", "gap-1.5", undefined)}>
      <span>+</span>
      <KeyDisplay keys={["Shift"]} />
      <span>to save as private</span>
    </span>
  </div>
);
