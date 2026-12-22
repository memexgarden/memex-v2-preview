import { type RefObject } from "react";
import { ComposerActionGroup } from "@/features/core/ui/coss/composer";
import { Button } from "@/features/core/ui/coss/button";
import { useLogic } from "@/features/core/logic/use-logic";
import { NotesListLogic } from "./notes-list-logic";
import { NoteEditorFooterLogic } from "./note-editor-footer-logic";
import type { MemexEditorRef } from "@/features/editor/types";
import type { EditorConfirmEditOptions } from "@/features/dashboard/types";
import { KeyDisplay } from "@/features/core/ui/components/key-display";
import {
  EditorVoiceInput,
  TagPicker,
} from "@/features/core/live/ui/ui-capabilities";
import { ReferenceActionTooltip } from "@/features/core/ui/components/shared-composer/reference-action-tooltip";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import {
  AtSignIcon,
  CheckIcon,
  ClockIcon,
  Trash2Icon,
  XIcon,
} from "@/features/icons/ui";

export const NoteEditorFooter = ({
  id,
  logic,
  editorRef,
  isTagPickerOpen,
  onOpenReferenceSearch,
  onAddYoutubeTimestamp,
  onCancel,
  onSave,
}: {
  id?: string;
  logic: NotesListLogic;
  editorRef: RefObject<MemexEditorRef | null>;
  isTagPickerOpen: boolean;
  onOpenReferenceSearch: () => void;
  onAddYoutubeTimestamp?: () => void;
  onCancel: () => void;
  onSave?: (options?: EditorConfirmEditOptions) => void;
}) => {
  const { logic: footerLogic, state: footerState } = useLogic({
    LogicClass: NoteEditorFooterLogic,
    deps: {},
  });
  const { addContextButtonRef } = footerLogic;

  return (
    <EditorVoiceInput
      editorRef={editorRef}
      triggerSize="sm"
      triggerTooltip="Dictate annotation"
    >
      {({ isExpanded, control }) =>
        isExpanded ? (
          <div
            data-feature-part="NoteEditorVoiceInputSlot"
            className="flex items-center justify-end flex-1 min-w-0"
          >
            {control}
          </div>
        ) : (
          <>
            <ComposerActionGroup data-feature-part="LeftSide">
              <LazyTooltip
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    ref={addContextButtonRef}
                    onClick={onOpenReferenceSearch}
                    aria-label="Add reference"
                  >
                    <AtSignIcon size="16px" className="shrink-0" />
                  </Button>
                }
                side="top"
                align="center"
                sideOffset={4}
                content={<ReferenceActionTooltip />}
              />
              {control}
              {onAddYoutubeTimestamp ? (
                <LazyTooltip
                  render={
                    <Button
                      variant="ghost"
                      onClick={onAddYoutubeTimestamp}
                      size="icon-sm"
                      aria-label="Add current video timestamp"
                    >
                      <ClockIcon size="16px" className="shrink-0" />
                    </Button>
                  }
                  side="left"
                  align="center"
                  sideOffset={4}
                  content={"Add current video timestamp"}
                />
              ) : null}
              {/* <ButtonComponent
                    type="tertiary"
                    size="sm"
                    buttonRef={footerLogic.setAddTagButtonElement}
                    onClick={() => logic.setTagPickerOpen(id ?? 'new', true)}
                    icon="hashtag"
                    padding="0"
                    tooltip="Reference tags to include all content tagged with them"
                /> */}
              {isTagPickerOpen && (
                <TagPicker
                  targetRef={footerState.addTagButtonElement}
                  onSelect={(tag) => logic.handleTagSelect(id ?? "new", tag)}
                  onEscape={() => logic.setTagPickerOpen(id ?? "new", false)}
                  placement="left-start"
                  displayContext="editorFooter"
                  contentIds={[id ?? "new"]}
                />
              )}
            </ComposerActionGroup>
            <ComposerActionGroup align="end" data-feature-part="RightSide">
              {id && (
                <LazyTooltip
                  render={
                    <Button
                      variant="ghost"
                      onClick={() => {
                        logic.deleteNote(id);
                      }}
                      size="icon-sm"
                      aria-label="Delete Note"
                    >
                      <Trash2Icon size="16px" className="shrink-0" />
                    </Button>
                  }
                  side="left"
                  align="center"
                  sideOffset={4}
                  content={"Delete Note"}
                />
              )}
              <LazyTooltip
                render={
                  <Button
                    variant="ghost"
                    onClick={onCancel}
                    size="icon-sm"
                    aria-label="Cancel Edit"
                  >
                    <XIcon size="16px" className="shrink-0" />
                  </Button>
                }
                side="bottom"
                align="center"
                sideOffset={4}
                content={"Cancel Edit"}
              />
              <LazyTooltip
                render={
                  <Button
                    aria-label="Save note"
                    variant="default"
                    onClick={() => {
                      if (onSave) {
                        onSave();
                      } else {
                        void logic.saveNote({ id });
                      }
                    }}
                    size="icon"
                  >
                    <CheckIcon size="16px" className="shrink-0" />
                  </Button>
                }
                side="left"
                align="center"
                sideOffset={4}
                content={<SaveAnnotationTooltip />}
              />
            </ComposerActionGroup>
          </>
        )
      }
    </EditorVoiceInput>
  );
};

const SaveAnnotationTooltip = () => (
  <div
    data-feature-part="SaveAnnotationTooltipStack"
    className="flex w-max flex-col gap-1.5 whitespace-nowrap"
  >
    <div
      data-feature-part="SaveAnnotationTooltipTitle"
      className="flex items-center gap-1.5"
    >
      <KeyDisplay keys={["cmd", "Enter"]} />
      <span>to save</span>
    </div>
    <div
      data-feature-part="SaveAnnotationTooltipSubtitle"
      className="flex items-center gap-1.5"
    >
      <span>+</span>
      <KeyDisplay keys={["Shift"]} />
      <span>to save as private</span>
    </div>
  </div>
);
