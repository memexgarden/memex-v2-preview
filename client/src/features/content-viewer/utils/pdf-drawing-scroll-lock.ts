type PdfDrawingScrollLockSnapshot = {
  element: HTMLElement;
  overflowY: string;
  overscrollBehavior: string;
  touchAction: string;
  hadLockAttribute: boolean;
};

export function lockPdfDrawingScrollContainer(
  element: HTMLElement,
): PdfDrawingScrollLockSnapshot {
  const lock = {
    element,
    overflowY: element.style.overflowY,
    overscrollBehavior: element.style.overscrollBehavior,
    touchAction: element.style.touchAction,
    hadLockAttribute: element.dataset.pdfDrawingScrollLocked === "true",
  };

  element.style.overflowY = "hidden";
  element.style.overscrollBehavior = "contain";
  element.style.touchAction = "none";
  element.dataset.pdfDrawingScrollLocked = "true";

  return lock;
}

export function unlockPdfDrawingScrollContainer(
  lock: PdfDrawingScrollLockSnapshot,
): void {
  lock.element.style.overflowY = lock.overflowY;
  lock.element.style.overscrollBehavior = lock.overscrollBehavior;
  lock.element.style.touchAction = lock.touchAction;
  if (!lock.hadLockAttribute) {
    delete lock.element.dataset.pdfDrawingScrollLocked;
  }
}
