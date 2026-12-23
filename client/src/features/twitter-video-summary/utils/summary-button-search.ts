// X also puts an empty, full-size click-to-play button over the video with
// the same labels. Only the control-bar button has an icon. Before a video
// loads, X can instead show a `playButton` ("Play this video") with no
// `<video>` element yet.
export const PREVIEW_PLAY_BUTTON_SELECTOR =
  'button[data-testid="playButton"]:has(svg)';
export const VIDEO_CONTROL_BUTTON_SELECTOR = `button[aria-label="Play"]:has(svg), button[aria-label="Pause"]:has(svg), ${PREVIEW_PLAY_BUTTON_SELECTOR}`;

export const SUMMARY_BUTTON_CLASS = "memex-x-video-summary-button";

export function getPlayButtonsFromNode(
  deps: { document: Document },
  root: ParentNode | Node,
): HTMLButtonElement[] {
  if (!(root instanceof Element) && root !== deps.document) {
    return [];
  }

  const buttons: HTMLButtonElement[] = [];

  // X can add a button's icon after the button itself, so an added
  // node may be what makes its surrounding button match.
  const owner =
    root instanceof Element
      ? root.closest<HTMLButtonElement>(VIDEO_CONTROL_BUTTON_SELECTOR)
      : null;
  if (owner) {
    buttons.push(owner);
  }

  if ("querySelectorAll" in root) {
    buttons.push(
      ...Array.from(
        root.querySelectorAll<HTMLButtonElement>(VIDEO_CONTROL_BUTTON_SELECTOR),
      ),
    );
  }

  return buttons;
}

export function hasExistingSummaryButton(
  playButton: HTMLButtonElement,
): boolean {
  if (
    playButton.nextElementSibling?.classList.contains(SUMMARY_BUTTON_CLASS) ||
    playButton.previousElementSibling?.classList.contains(SUMMARY_BUTTON_CLASS)
  ) {
    return true;
  }

  return Array.from(playButton.parentElement?.children ?? []).some((element) =>
    element.classList.contains(SUMMARY_BUTTON_CLASS),
  );
}

export function findVideoForButton(
  button: HTMLButtonElement,
): HTMLVideoElement | null {
  let current: HTMLElement | null = button.parentElement;
  while (current && current.tagName !== "ARTICLE") {
    const video = current.querySelector("video");
    if (video) {
      return video;
    }
    current = current.parentElement;
  }
  return current?.querySelector("video") ?? null;
}

export function findButtonForVideo(
  video: HTMLVideoElement,
): HTMLButtonElement | null {
  let current: HTMLElement | null = video.parentElement;
  while (current) {
    const button = current.querySelector<HTMLButtonElement>(
      `.${SUMMARY_BUTTON_CLASS}`,
    );
    if (button) {
      return button;
    }
    if (current.tagName === "ARTICLE") {
      return null;
    }
    current = current.parentElement;
  }
  return null;
}
