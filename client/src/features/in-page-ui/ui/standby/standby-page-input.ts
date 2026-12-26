import { isInsideEditor } from "@/features/core/utils/editor-detection";
import { isSelectionEventInsideEditor } from "../../utils/tooltip-event-targets";
import { getLiveTextSelectionRange } from "../highlighting-tooltip/tooltip-visibility";

/** Follows the page input that the in-page UI reacts to. Returns the stop. */
export function followStandbyPageInput({
  pageWindow,
  onKey,
  onSelection,
  onAddressChange,
  onReturnToPage,
}: {
  pageWindow: Window & typeof globalThis;
  onKey(event: KeyboardEvent): void;
  /** Also when a click or a key ends while the same text is still selected. */
  onSelection(range: Range, hasChanged: boolean): void;
  onAddressChange(): void;
  onReturnToPage(): void;
}): () => void {
  const { document } = pageWindow;
  const controller = new AbortController();
  const { signal } = controller;
  const capture = { capture: true, signal };

  const handleSelection = (event: Event) => {
    const range = getLiveTextSelectionRange(pageWindow);
    if (
      range &&
      !isInsideEditor(null, document) &&
      !isSelectionEventInsideEditor({
        event,
        ownerDocument: document,
        ownerWindow: pageWindow,
      })
    ) {
      onSelection(range, event.type === "selectionchange");
    }
  };
  for (const type of ["selectionchange", "mouseup", "keyup", "touchend"]) {
    document.addEventListener(type, handleSelection, { signal });
  }

  // On the window in the capture phase, before the shortcuts see the key.
  pageWindow.addEventListener("keydown", onKey, capture);
  pageWindow.addEventListener("keyup", onKey, capture);

  pageWindow.addEventListener("popstate", onAddressChange, { signal });
  pageWindow.addEventListener("hashchange", onAddressChange, { signal });

  const handleReturn = () => {
    if (document.visibilityState === "visible") onReturnToPage();
  };
  document.addEventListener("visibilitychange", handleReturn, { signal });
  pageWindow.addEventListener("focus", handleReturn, { signal });

  return () => controller.abort();
}
