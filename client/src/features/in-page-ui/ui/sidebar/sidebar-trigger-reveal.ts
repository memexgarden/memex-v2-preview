const CORNER_FRACTION = 0.15;

/** Without a pointer that can hover, nobody can bring the button up. */
export const isTriggerAlwaysRevealed = () =>
  !window.matchMedia("(hover: hover)").matches;

/** Reports when the pointer comes to the corner of the button, or leaves it. */
export function followTriggerCorner({
  getPosition,
  onChange,
  isRevealed = false,
  signal,
}: {
  getPosition(): "top" | "bottom";
  onChange(isRevealed: boolean): void;
  /** A button that shows already stays until the pointer moves. */
  isRevealed?: boolean;
  signal: AbortSignal;
}): void {
  const hover = window.matchMedia("(hover: hover)");
  const reset = () => onChange(!hover.matches);
  const move = (event: MouseEvent) => {
    if (!hover.matches) return;
    const distanceY =
      getPosition() === "top"
        ? event.clientY
        : window.innerHeight - event.clientY;
    // Keep the entire button reachable even in a narrow window.
    onChange(
      window.innerWidth - event.clientX <=
        Math.max(52, window.innerWidth * CORNER_FRACTION) &&
        distanceY <= Math.max(52, window.innerHeight * CORNER_FRACTION),
    );
  };
  window.addEventListener("mousemove", move, { capture: true, signal });
  document.documentElement.addEventListener("mouseleave", reset, { signal });
  window.addEventListener("blur", reset, { signal });
  hover.addEventListener("change", reset, { signal });
  if (!isRevealed) reset();
}
