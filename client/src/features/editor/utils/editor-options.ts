import type { Content, Editor } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extension-placeholder";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import type { Slice } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { hasFocusElsewhere } from "@/features/core/utils/has-focus-elsewhere";
import type { MemexContentEntityResolver } from "@/features/core/utils/content-entity-resolver";
import { MEMEX_KATEX_OPTIONS, MemexImage } from "./document-extensions";
import { InlineChipKeysExtension } from "./extensions/inline-chip-keys-extension";
import { Mathematics } from "./extensions/offscreen-mathematics-extension";
import { ParagraphTextAlignExtension } from "./extensions/paragraph-text-align-extension";
import { SearchHighlightExtension } from "./extensions/search-highlight-extension";
import { StreamAnimationExtension } from "./extensions/stream-animation-extension";
import { VoiceProcessingPlaceholderExtension } from "./extensions/voice-processing-placeholder-extension";
import {
  createMentionSuggestionExtension,
  createTagPickerSuggestionExtension,
} from "./suggestion-extensions";
import { serializeComposerClipboardText } from "./t3-composer-content";
import { isComposerComposing } from "./t3-composer-keyboard";
import {
  COMPOSER_UNDO_GROUP_DELAY,
  ComposerUndoGroupingExtension,
} from "./t3-composer-undo-grouping";
import type { MemexEditorLogicProps } from "../types";
import { BlockMention, InlineMention, InlineUser } from "../ui/nodes";
import { handleEditorDrop } from "./editor-drop";
import { handleEditorPaste } from "./editor-paste";
import { type EditorContext, getCurrentLiveEditor } from "./live-editor";
import { hydratePastedReferences } from "./pasted-reference-hydration";

/** Builds the options of the Tiptap editor: its schema, content and handlers. */
export function createEditorOptions(
  context: Pick<
    EditorContext,
    | "deps"
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
    | "registerCleanup"
  >,
  {
    props,
    content,
    onCreate,
    onKeydown,
    getContentEntityResolver,
    getDraggedPageImageUrl,
    onImageDropEnd,
  }: {
    props: MemexEditorLogicProps;
    content: Content | undefined;
    onCreate: (editor: Editor) => void;
    /** Returns true when Tiptap must not see the key. */
    onKeydown: (event: KeyboardEvent) => boolean;
    getContentEntityResolver: () => MemexContentEntityResolver;
    getDraggedPageImageUrl: () => string | null;
    onImageDropEnd: () => void;
  },
) {
  const editorId = props.editorId;
  const editorState = props.editorState ?? "default";
  return {
    injectCSS: false,
    immediatelyRender: false,
    // A node, mark or attribute extension here also belongs in
    // `createMemexDocumentExtensions`: static content builds the
    // same schema from it.
    extensions: [
      StarterKit.configure({
        undoRedo: { newGroupDelay: COMPOSER_UNDO_GROUP_DELAY },
      }),
      ComposerUndoGroupingExtension,
      TaskList,
      TaskItem.configure({ nested: true }),
      MemexImage,
      Placeholder.configure({
        placeholder: props.placeholder ?? "Type something...",
        emptyEditorClass: "is-editor-empty",
        showOnlyWhenEditable: !props.showPlaceholderWhenReadOnly,
      }),
      ...(editorState === "search"
        ? []
        : [
            createMentionSuggestionExtension(
              props.events,
              editorId,
              // Notes allow inserting a reference directly after text.
              props.context === "notes",
            ),
          ]),
      createTagPickerSuggestionExtension(props.events, editorId),
      InlineMention,
      InlineUser,
      BlockMention,
      Mathematics.configure({ katexOptions: MEMEX_KATEX_OPTIONS }),
      StreamAnimationExtension.configure({
        enabled: props.type === "assistant" && props.isStreaming,
      }),
      SearchHighlightExtension.configure({
        query: props.highlightQuery || "",
        literal: props.context === "agent-chat",
      }),
      VoiceProcessingPlaceholderExtension,
      InlineChipKeysExtension,
      TableKit.configure({ table: { resizable: false } }),
      ParagraphTextAlignExtension,
    ],
    content,
    editable: !!props.editable,
    autofocus:
      props.focusWhenReady === true &&
      !(props.keepOtherFocus === true && hasFocusElsewhere()),
    onCreate: ({ editor }: { editor: Editor }) => onCreate(editor),
    onUpdate: ({ editor }: { editor: Editor }) =>
      context.getInputs().onContentChanged?.(editor.getJSON()),
    editorProps: {
      attributes: {
        class: `memex-editor ${props.context === "agent-chat" ? "composer-tiptap" : ""} ${props.className || ""} ${props.type ?? "user"}`,
        ...(props.editable ? { "data-slot": "composer-input" } : {}),
        role: "textbox",
        "aria-multiline": editorState === "search" ? "false" : "true",
        "aria-label":
          props.editorState === "search"
            ? "Search"
            : props.context === "agent-chat"
              ? "Chat message"
              : props.context === "notes"
                ? "Note editor"
                : "Text editor",
      },
      handlePaste: (view: EditorView, event: ClipboardEvent, slice: Slice) =>
        handleEditorPaste(context, { view, event, slice }),
      handleDrop: (
        view: {
          posAtCoords: (coords: {
            left: number;
            top: number;
          }) => { pos: number } | null;
        },
        event: DragEvent,
      ) =>
        handleEditorDrop(context, {
          view,
          event,
          draggedPageImageUrl: getDraggedPageImageUrl(),
          onImageDropEnd,
        }),
      handleDOMEvents: {
        keydown: (view: EditorView, event: KeyboardEvent) => {
          if (isComposerComposing(view, event)) {
            event.stopPropagation();
            return event.key === "Enter";
          }
          if (onKeydown(event)) return true;
          context.getInputs().onKeyDown?.(event);
          return event.defaultPrevented;
        },
        keyup: (_view: unknown, event: Event) => {
          event.stopPropagation();
          return false;
        },
        input: (_view: unknown, event: Event) => {
          event.stopPropagation();
          return false;
        },
        beforeinput: (_view: unknown, event: Event) => {
          event.stopPropagation();
          return false;
        },
      },
      transformPasted: (slice: Slice) =>
        getCurrentLiveEditor(context)
          ? hydratePastedReferences({
              slice,
              inputs: context.getInputs(),
              deps: context.deps,
              getContentEntityResolver,
            })
          : slice,
      transformCopied: (slice: Slice) => slice,
      clipboardTextSerializer: serializeComposerClipboardText,
    },
  };
}
