const SEARCH_TARGET_PULSE_CLASS = "settings-search-target-pulse";

/** Cmd/Ctrl+F, or `/` outside a text field. */
export function isSettingsSearchShortcut(
  event: globalThis.KeyboardEvent,
  target: HTMLElement,
): boolean {
  const isFindShortcut =
    event.key.toLowerCase() === "f" &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey;
  const isSlashShortcut =
    event.key === "/" &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    target.tagName !== "INPUT" &&
    target.tagName !== "TEXTAREA" &&
    !target.isContentEditable;
  return isFindShortcut || isSlashShortcut;
}

/** Scrolls to the row or group of a search result and marks it. Returns false without one. */
export function revealSearchTarget(
  target: HTMLElement | null | undefined,
): boolean {
  if (!target) {
    return false;
  }
  const prefersReducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  target.scrollIntoView({
    behavior: prefersReducedMotion ? "auto" : "smooth",
    block: target.tagName === "SECTION" ? "start" : "center",
  });
  target.focus({
    preventScroll: true,
  });
  target.classList.remove(SEARCH_TARGET_PULSE_CLASS);
  if (prefersReducedMotion) {
    return true;
  }
  void target.offsetWidth;
  target.classList.add(SEARCH_TARGET_PULSE_CLASS);
  target.addEventListener(
    "blur",
    () => target.classList.remove(SEARCH_TARGET_PULSE_CLASS),
    {
      once: true,
    },
  );
  return true;
}
