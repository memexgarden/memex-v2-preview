export const isEditableKeyboardTarget = (
  target: EventTarget | null,
): boolean => {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    target.closest('input, textarea, select, [contenteditable="true"]') != null
  );
};
export const isResultNavigationKeyboardExcludedTarget = (
  target: EventTarget | null,
): boolean => {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    isEditableKeyboardTarget(target) ||
    target.closest(
      [
        "button",
        "a",
        "select",
        '[role="button"]',
        '[role="menuitem"]',
        '[data-result-card-interactive="true"]',
        '[data-result-card-action-menu="true"]',
      ].join(","),
    ) != null
  );
};
