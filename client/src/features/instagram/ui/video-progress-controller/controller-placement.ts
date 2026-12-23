import { clamp } from "./video-values";

export const CONTROLLER_HEIGHT_PX = 38;
const CONTROLLER_MARGIN_PX = 10;
const MIN_CONTROLLER_WIDTH_PX = 300;
const MAX_CONTROLLER_WIDTH_PX = 640;
const MIN_VIDEO_WIDTH_PX = 220;
const MIN_VIDEO_HEIGHT_PX = 180;

export function shouldShowController(rect: DOMRect): boolean {
  return (
    rect.width >= MIN_VIDEO_WIDTH_PX &&
    rect.height >= MIN_VIDEO_HEIGHT_PX &&
    rect.bottom > 0 &&
    rect.top < window.innerHeight &&
    rect.right > 0 &&
    rect.left < window.innerWidth
  );
}

export function rectContainsPoint(
  rect: DOMRect,
  clientX: number,
  clientY: number,
) {
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom
  );
}

/** The position in the host: above the lower edge of the video, centred. */
export function getControllerPlacement(
  videoRect: DOMRect,
  hostRect: DOMRect,
): { left: number; top: number; width: number } {
  const availableWidth = Math.max(
    MIN_CONTROLLER_WIDTH_PX,
    hostRect.width - CONTROLLER_MARGIN_PX * 2,
  );
  const width = Math.min(
    Math.max(
      videoRect.width - CONTROLLER_MARGIN_PX * 2,
      MIN_CONTROLLER_WIDTH_PX,
    ),
    MAX_CONTROLLER_WIDTH_PX,
    availableWidth,
  );
  const videoLeftInHost = videoRect.left - hostRect.left;
  const videoBottomInHost = videoRect.bottom - hostRect.top;
  const left = clamp(
    videoLeftInHost + (videoRect.width - width) / 2,
    CONTROLLER_MARGIN_PX,
    hostRect.width - width - CONTROLLER_MARGIN_PX,
  );
  const top = clamp(
    videoBottomInHost - CONTROLLER_HEIGHT_PX - CONTROLLER_MARGIN_PX,
    CONTROLLER_MARGIN_PX,
    hostRect.height - CONTROLLER_HEIGHT_PX - CONTROLLER_MARGIN_PX,
  );

  return { left, top, width };
}
