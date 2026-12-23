import {
  getImageNativeFullscreenDetailsFromTarget,
  isResultCardInteractiveTarget,
} from "./card-event-targets";
import { IMAGE_NATIVE_FULLSCREEN_TARGET_ATTRIBUTE } from "./constants";
import type {
  CardMouseEvent as MouseEvent,
  CardPointerEvent as PointerEvent,
} from "./shell-event-types";
import { showImageInMobileNativeFullscreen } from "./utils/mobile-open";
import { requestMobileNativeVibration } from "@/features/search/ui/result-cards/utils/mobile-native-vibration";
import type { ResultCardElements } from "./result-card-elements";
import type { ResultCardOverlays } from "./result-card-overlays";
import type { ResultCardClickSuppression } from "./result-card-click-suppression";

const CARD_LONG_PRESS_ACTION_MENU_DELAY_MS = 550;
const CARD_LONG_PRESS_CANCEL_DISTANCE_PX = 10;
const CARD_LONG_PRESS_VIBRATION_PATTERN_MS = 35;

export interface ResultCardLongPressContext {
  readonly elements: Pick<ResultCardElements, "cardRef">;
  readonly overlays: Pick<
    ResultCardOverlays,
    | "closeMobileActionSheet"
    | "handleMobileSheetBackdropPointerDown"
    | "openMobileActionSheet"
  >;
  readonly suppression: Pick<
    ResultCardClickSuppression,
    "armNextCardClickSuppression"
  >;
}

/** Opens the action sheet or the native image viewer after a long press or a context menu request. */
export function createResultCardLongPress(ctx: ResultCardLongPressContext) {
  let cardLongPressActionMenuTimeout: number | null = null;
  let cardLongPressStartPoint: { x: number; y: number } | null = null;

  const clearCardLongPressActionMenuTimeout = () => {
    if (cardLongPressActionMenuTimeout != null) {
      window.clearTimeout(cardLongPressActionMenuTimeout);
      cardLongPressActionMenuTimeout = null;
    }
    cardLongPressStartPoint = null;
  };

  const requestImageNativeFullscreenFromTarget = (
    target: EventTarget | null,
  ): boolean => {
    const fullscreenDetails = getImageNativeFullscreenDetailsFromTarget(target);
    if (fullscreenDetails == null) {
      return false;
    }

    if (
      !showImageInMobileNativeFullscreen({
        url: fullscreenDetails.url,
        altText: fullscreenDetails.altText,
      })
    ) {
      return false;
    }

    ctx.overlays.closeMobileActionSheet();
    return true;
  };

  const requestImageNativeFullscreenFromCard = (): boolean => {
    const fullscreenTarget = ctx.elements.cardRef.current?.querySelector(
      `[${IMAGE_NATIVE_FULLSCREEN_TARGET_ATTRIBUTE}]`,
    );

    return requestImageNativeFullscreenFromTarget(fullscreenTarget ?? null);
  };

  const handleCardContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if (!requestImageNativeFullscreenFromTarget(event.target)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    ctx.suppression.armNextCardClickSuppression(500);
  };

  const handleCardLongPressPointerDown = (
    event: PointerEvent<HTMLDivElement>,
    params: { isEnabled: boolean },
  ) => {
    clearCardLongPressActionMenuTimeout();

    const target = event.target as HTMLElement | null;
    if (!event.currentTarget.contains(target)) {
      ctx.overlays.handleMobileSheetBackdropPointerDown(target);
      return;
    }
    if (
      !params.isEnabled ||
      event.pointerType !== "touch" ||
      event.button !== 0
    ) {
      return;
    }

    if (isResultCardInteractiveTarget(target)) {
      return;
    }

    cardLongPressStartPoint = {
      x: event.clientX,
      y: event.clientY,
    };
    cardLongPressActionMenuTimeout = window.setTimeout(() => {
      cardLongPressActionMenuTimeout = null;
      cardLongPressStartPoint = null;
      ctx.suppression.armNextCardClickSuppression(500);
      requestMobileNativeVibration(CARD_LONG_PRESS_VIBRATION_PATTERN_MS);
      if (requestImageNativeFullscreenFromTarget(target)) {
        return;
      }

      ctx.overlays.openMobileActionSheet();
    }, CARD_LONG_PRESS_ACTION_MENU_DELAY_MS);
  };

  const handleCardLongPressPointerMove = (
    event: PointerEvent<HTMLDivElement>,
  ) => {
    if (cardLongPressStartPoint == null) {
      return;
    }

    if (
      Math.abs(event.clientX - cardLongPressStartPoint.x) <=
        CARD_LONG_PRESS_CANCEL_DISTANCE_PX &&
      Math.abs(event.clientY - cardLongPressStartPoint.y) <=
        CARD_LONG_PRESS_CANCEL_DISTANCE_PX
    ) {
      return;
    }

    clearCardLongPressActionMenuTimeout();
  };

  const handleCardLongPressPointerEnd = () => {
    clearCardLongPressActionMenuTimeout();
  };

  return {
    requestImageNativeFullscreenFromCard,
    handleCardContextMenu,
    handleCardLongPressPointerDown,
    handleCardLongPressPointerMove,
    handleCardLongPressPointerEnd,
    clearCardLongPressActionMenuTimeout,
  };
}
