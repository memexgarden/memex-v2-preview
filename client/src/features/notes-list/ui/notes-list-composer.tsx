import type { Props } from "./notes-list-props";
import type { useUIContext } from "@/features/core/live/ui/context-provider";
import type { useNotesListLogics } from "./use-notes-list-logics";
import { isXUrl } from "../utils/notes-list-display-model";
import { isSocialPostContentType } from "@app/common/features/core/utils/content/required-media-ready";
import { getSocialVideoPostTypeForUrl } from "@/features/social-media/utils/social-post-video";
import { type ReactNode } from "react";
import { TooltipProvider } from "@/features/core/ui/coss/tooltip";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/features/core/ui/coss/toggle-group";
import type { Content } from "@tiptap/react";
import { NotesListLogic } from "./notes-list-logic";
import type { AnnotationRelatedAnnotationsFilter } from "../types";
import { NotesListViewLogic } from "./notes-list-view-logic";
import type { MemexEditorRef } from "@/features/editor/types";
import { AnnotationEditor } from "@/features/core/live/ui/ui-capabilities";
import type { EditorConfirmEditOptions } from "@/features/dashboard/types";
import type { IconSource } from "@/features/icons/types";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { AtSignIcon, CommentIcon } from "@/features/icons/ui";
import { NoteEditorFooter } from "./note-editor-footer";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";

type SegmentedToggleOption<Value extends string> = {
  value: Value;
  label: ReactNode;
  ariaLabel: string;
  icon: IconSource;
};

const ANNOTATION_RELATED_ANNOTATION_FILTER_OPTIONS: Array<
  SegmentedToggleOption<AnnotationRelatedAnnotationsFilter>
> = [
  {
    value: "replies",
    label: "Replies",
    ariaLabel: "Show replies",
    icon: CommentIcon,
  },
  {
    value: "quotes",
    label: "Quotes",
    ariaLabel: "Show quotes",
    icon: AtSignIcon,
  },
];

export const NotesListComposer = (props: {
  context: ReturnType<typeof useUIContext>;
  logic: NotesListLogic;
  viewLogic: NotesListViewLogic;
  isAnnotationRepliesMode: boolean;
  annotationRelatedAnnotationsFilter: AnnotationRelatedAnnotationsFilter;
  initialNewNoteContent: Content | undefined;
  initialNewNoteContentRequestKey: number | undefined;
  displayContext: Props["displayContext"];
  resolvedContentEntity: ReturnType<
    typeof useNotesListLogics
  >["resolvedContentEntity"];
  annotationReferenceSuppressionContentEntityId: string | undefined;
  hasNewNoteComposerActivated: boolean;
  canEditSelectedSource: boolean;
  selectedNotesRenderKey: string;
  isTagPickerOpen: boolean;
}) => {
  const {
    context,
    logic,
    viewLogic,
    isAnnotationRepliesMode,
    annotationRelatedAnnotationsFilter,
    resolvedContentEntity,
    annotationReferenceSuppressionContentEntityId,
    hasNewNoteComposerActivated,
    canEditSelectedSource,
    selectedNotesRenderKey,
    isTagPickerOpen,
  } = props;
  const setHasNewNoteComposerActivated = viewLogic.setNewNoteComposerActivated;
  const setNewNoteEditorInitialDisplayReady =
    viewLogic.setNewNoteEditorInitialDisplayReady;
  const newNoteEditorRef = viewLogic.newNoteEditorRef;
  const openNewNoteReferenceSearch = viewLogic.openNewNoteReferenceSearch;
  const handleNewNoteConfirm = (options?: EditorConfirmEditOptions) => {
    void logic.saveNote({
      saveAsPrivate: options?.saveAsPrivate,
      onNewNoteId: (noteId) => {
        viewLogic.addExpandedNewlySavedNote(noteId);
      },
    });
  };
  const focusNewNoteEditorIfNeeded = (editor: MemexEditorRef | null) =>
    viewLogic.focusNewNoteEditorIfNeeded(editor, {
      canEditSelectedSource,
      autoFocusKey: selectedNotesRenderKey,
    });
  const handleNewNoteEditorRef = (ref: MemexEditorRef | null) => {
    viewLogic.setNewNoteEditor(ref);
    context.globalLogic.registerEditor(DEFAULT_NOTES_EDITOR_ID, ref);
    focusNewNoteEditorIfNeeded(ref);
  };
  const activateNewNoteComposer = () => {
    setHasNewNoteComposerActivated(true);
    context.globalLogic.setActiveEditorId(DEFAULT_NOTES_EDITOR_ID);
  };
  const cancelNewNoteEdit = () => {
    logic.cancelNoteEdit();
    setHasNewNoteComposerActivated(false);
  };
  const addYoutubeTimestampToNewNote = () => {
    context.events.emitDetached({
      type: "youtubeTimestampReferenceRequested",
      routing: "new-note",
    });
  };
  const addSocialVideoTimestampToNewNote = () => {
    context.events.emitDetached({
      type: "videoTimestampReferenceRequested",
      routing: "new-note",
    });
  };
  const isYoutubeContentEntity =
    resolvedContentEntity?.type === "youtube" ||
    resolvedContentEntity?.type === "youtubeShorts";
  const isSocialVideoContentEntity =
    isSocialPostContentType(resolvedContentEntity?.type) ||
    (resolvedContentEntity?.type === "web" &&
      (isXUrl(resolvedContentEntity.url) ||
        getSocialVideoPostTypeForUrl(resolvedContentEntity.url) != null));
  const onAddYoutubeTimestamp =
    props.displayContext !== "sidebar"
      ? undefined
      : isYoutubeContentEntity
        ? addYoutubeTimestampToNewNote
        : isSocialVideoContentEntity
          ? addSocialVideoTimestampToNewNote
          : undefined;
  const segmentedOptions2: {
    value: AnnotationRelatedAnnotationsFilter;
    ariaLabel: string;
    label?: ReactNode;
    icon?: IconSource;
    tooltip?: ReactNode;
  }[] = ANNOTATION_RELATED_ANNOTATION_FILTER_OPTIONS;
  return (
    <>
      {isAnnotationRepliesMode ? (
        <TooltipProvider>
          <ToggleGroup
            value={[annotationRelatedAnnotationsFilter]}
            aria-label={"Filter related annotations"}
            className={"self-stretch mt-2 mr-2 mb-0 ml-2"}
            data-feature-part={"RelatedAnnotationsToggle"}
            onValueChange={(values) =>
              logic.applyAnnotationRelatedAnnotationsToggleValue(values[0])
            }
          >
            {" "}
            {segmentedOptions2.map((option) => (
              <LazyTooltip
                key={option.value}
                render={
                  <ToggleGroupItem
                    value={option.value}
                    aria-label={option.ariaLabel}
                    onMouseDown={(event) => event.preventDefault()}
                  />
                }
                disabled={!option.tooltip}
                side="top"
                align="center"
                sideOffset={4}
                content={option.tooltip}
              >
                {option.icon ? <SourceIcon icon={option.icon} /> : null}
                {option.label}
              </LazyTooltip>
            ))}
          </ToggleGroup>
        </TooltipProvider>
      ) : null}
      <div
        data-feature-part="TopEditorContainer"
        className="flex flex-none min-w-0 w-full p-2"
      >
        <div
          data-feature-part="AddNoteComposerCard"
          data-testid="add-note-composer-card"
          className="w-full min-w-0"
          onPointerDownCapture={activateNewNoteComposer}
          onKeyDownCapture={activateNewNoteComposer}
        >
          <AnnotationEditor
            key={`${DEFAULT_NOTES_EDITOR_ID}:${
              props.initialNewNoteContentRequestKey ?? 0
            }`}
            editorId={DEFAULT_NOTES_EDITOR_ID}
            ref={handleNewNoteEditorRef}
            content={props.initialNewNoteContent}
            onConfirm={handleNewNoteConfirm}
            onCancel={cancelNewNoteEdit}
            placeholder={
              isAnnotationRepliesMode ? "Add a reply..." : "Add a note..."
            }
            currentContentEntityId={
              annotationReferenceSuppressionContentEntityId
            }
            onInitialDisplayReady={() =>
              setNewNoteEditorInitialDisplayReady(true)
            }
            composerFooter={
              hasNewNoteComposerActivated ? (
                <NoteEditorFooter
                  logic={logic}
                  editorRef={newNoteEditorRef}
                  isTagPickerOpen={isTagPickerOpen}
                  onOpenReferenceSearch={openNewNoteReferenceSearch}
                  onCancel={cancelNewNoteEdit}
                  onAddYoutubeTimestamp={onAddYoutubeTimestamp}
                  onSave={handleNewNoteConfirm}
                />
              ) : null
            }
          />
        </div>
      </div>
    </>
  );
};
