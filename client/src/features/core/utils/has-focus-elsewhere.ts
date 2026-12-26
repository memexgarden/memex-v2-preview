import { isFormElement } from "./editor-detection";

/**
 * True when the person (or another control) has put focus somewhere on the
 * page; a delayed or automatic focus must not take it away.
 */
export function hasFocusElsewhere(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  return active != null && active !== document.body;
}

/**
 * True while the person has text selected on the page, or the cursor in a text
 * field other than `ownField`. Taking the focus then clears that selection, or
 * sends what they type to the wrong field. A button that was just pressed does
 * not count, unlike in `hasFocusElsewhere`.
 */
export function isUsingOtherText(ownField?: Element): boolean {
  if (typeof document === "undefined") return false;
  const selection = document.getSelection();
  if (selection && !selection.isCollapsed && selection.toString().trim()) {
    return true;
  }
  let active = document.activeElement;
  // The injected UI is in a shadow root, which reports only its host.
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return (
    active instanceof HTMLElement &&
    active !== ownField &&
    (active.isContentEditable || isFormElement(active))
  );
}
