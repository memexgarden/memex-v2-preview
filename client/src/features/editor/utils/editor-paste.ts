import type { JSONContent } from "@tiptap/react";
import type { Slice } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import {
  clipboardContainsReferences,
  compactComposerReferences,
  composerParagraphInsertion,
  inlineChipInsertion,
  plainTextParagraphInsertion,
  readPastedPlainText,
} from "../t3-composer-content";
import { markAsClipboardEdit } from "../t3-composer-undo-grouping";
import { insertAndUploadImage } from "./editor-image-upload";
import { type EditorContext, getCurrentLiveEditor } from "./live-editor";

const normalizeSingleLineText = (value: string): string =>
  value.replace(/\r?\n+/g, " ");

/** Handles the pastes that Tiptap must not handle, and returns true for them. */
export function handleEditorPaste(
  context: Pick<
    EditorContext,
    "deps" | "getEditor" | "getInputs" | "registerCleanup"
  >,
  {
    view,
    event,
    slice,
  }: { view: EditorView; event: ClipboardEvent; slice: Slice },
): boolean {
  const editor = getCurrentLiveEditor(context);
  const clipboardData = event.clipboardData;
  if (!editor?.isEditable || !clipboardData) return false;
  const text = readPastedPlainText(clipboardData);
  if (context.getInputs().editorState === "search") {
    if (text.trim().length === 0) return false;
    event.preventDefault();
    event.stopPropagation();
    editor
      .chain()
      .focus(false, { scrollIntoView: false })
      .command(({ tr }) => {
        markAsClipboardEdit(tr, "paste");
        return true;
      })
      .insertContent({
        type: "text",
        text: normalizeSingleLineText(text),
      })
      .run();
    return true;
  }
  const imageItems = Array.from(clipboardData.items).filter((item) =>
    item.type.startsWith("image/"),
  );
  if (imageItems.length > 0) {
    event.preventDefault();
    event.stopPropagation();
    for (const item of imageItems) {
      const file = item.getAsFile();
      if (file) void insertAndUploadImage(context, { file });
    }
    return true;
  }
  if (text && view.state.selection.$from.parent.type.spec.code) {
    event.preventDefault();
    event.stopPropagation();
    const { from, to } = view.state.selection;
    view.dispatch(
      markAsClipboardEdit(
        view.state.tr.insertText(text, from, to),
        "paste",
      ).scrollIntoView(),
    );
    return true;
  }
  if (context.getInputs().context !== "agent-chat") return false;
  const hasReferences = clipboardContainsReferences(slice);
  if (!hasReferences && text.length === 0) return false;
  const pastedDocument = hasReferences
    ? (compactComposerReferences({
        type: "doc",
        content: slice.content.toJSON(),
      }) as JSONContent)
    : null;
  const content = pastedDocument
    ? composerParagraphInsertion(pastedDocument.content ?? [])
    : plainTextParagraphInsertion(text);
  const insertion = inlineChipInsertion(
    view.state.doc,
    view.state.selection,
    content,
  );
  event.preventDefault();
  event.stopPropagation();
  editor
    .chain()
    .command(({ tr }) => {
      markAsClipboardEdit(tr, "paste");
      return true;
    })
    .insertContentAt(insertion.range, insertion.content)
    .scrollIntoView()
    .run();
  return true;
}
