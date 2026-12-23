import type { Editor } from "obsidian";
import {
  formatDroppedMemexResultCardCodeBlock,
  getEditorPositionAfterInsertedText,
  MEMEX_RESULT_CARD_DRAG_MIME_TYPE,
} from "@/features/obsidian/utils/result-card-format";

export function handleObsidianEditorDrop(
  event: DragEvent,
  editor: Editor,
): void {
  if (event.defaultPrevented) {
    return;
  }

  const resultCardCodeBlock = event.dataTransfer?.getData(
    MEMEX_RESULT_CARD_DRAG_MIME_TYPE,
  );
  if (resultCardCodeBlock?.trim()) {
    event.preventDefault();
    const insertAt = editor.getCursor();
    const insertedText =
      formatDroppedMemexResultCardCodeBlock(resultCardCodeBlock);
    editor.replaceRange(insertedText, insertAt);
    editor.setCursor(
      getEditorPositionAfterInsertedText(insertAt, insertedText),
    );
    return;
  }

  const rawData = event.dataTransfer?.getData("application/x-memex-reference");
  if (!rawData) {
    return;
  }

  const parsed = parseMemexReferenceDragData(rawData);
  if (parsed == null) {
    return;
  }

  event.preventDefault();
  editor.replaceRange(`[[memex:${parsed.contentId}]]`, editor.getCursor());
}

function parseMemexReferenceDragData(
  rawData: string,
): { contentId: string } | null {
  try {
    const parsed = JSON.parse(rawData) as { contentId?: string };
    if (!parsed.contentId) {
      return null;
    }
    return { contentId: parsed.contentId };
  } catch {
    return null;
  }
}
