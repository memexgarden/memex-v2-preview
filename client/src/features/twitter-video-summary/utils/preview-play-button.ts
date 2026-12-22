const PREVIEW_PLAY_BUTTON_GAP_PX = 8;
const PREVIEW_PLAY_ICON_SIZE_PX = 26;

/**
 * X's preview play button draws its round background inside its SVG, so
 * keep that circle and put the Memex logo where the play triangle was.
 */
export function replacePreviewPlayIcon(
  deps: { document: Document },
  button: HTMLButtonElement,
  sourceIcon: SVGSVGElement,
  icon: HTMLImageElement,
): void {
  for (const path of Array.from(sourceIcon.querySelectorAll("path"))) {
    path.remove();
  }
  icon.width = PREVIEW_PLAY_ICON_SIZE_PX;
  icon.height = PREVIEW_PLAY_ICON_SIZE_PX;
  const slot = deps.document.createElement("span");
  slot.style.cssText =
    "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none";
  slot.appendChild(icon);
  button.appendChild(slot);
}

/**
 * X stacks the preview play button's siblings in a column. Shift the
 * play button left by half of the Memex button and the gap, and anchor
 * the Memex button to its right, so the pair stays centred where X
 * centred the play button. Without CSS anchor positioning the Memex
 * button stays below the play button.
 */
export function placeNextTo(
  deps: { supportsCss: (condition: string) => boolean },
  sourceButton: HTMLButtonElement,
  button: HTMLButtonElement,
  nextAnchorNumber: () => number,
): void {
  if (!deps.supportsCss("anchor-name: --memex-x-play")) {
    return;
  }
  const anchorName = `--memex-x-play-${nextAnchorNumber()}`;
  const gap = PREVIEW_PLAY_BUTTON_GAP_PX;
  // Both buttons have the play button's size, so half the Memex button
  // is half of the play button's own width.
  sourceButton.style.setProperty("anchor-name", anchorName);
  sourceButton.style.setProperty("translate", `calc(-50% - ${gap / 2}px)`);
  button.style.setProperty("position", "absolute");
  button.style.setProperty("position-anchor", anchorName);
  button.style.setProperty("top", "anchor(top)");
  button.style.setProperty("left", `calc(anchor(right) + ${gap}px)`);
}
