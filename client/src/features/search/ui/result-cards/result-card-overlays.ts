import type {
  CardMouseEvent as MouseEvent,
  CardPointerEvent as PointerEvent,
  CardTouchEvent as TouchEvent,
} from "./shell-event-types";
import {
  lazyResultCardActionMenu,
  lazyResultCardMobileActionSheet,
  lazyResultCardTemplateEditor,
} from "@/features/core/live/ui/lazy-ui-modules";
import type { ResultCardCore } from "./result-card-core";
import type { ResultCardElements } from "./result-card-elements";
import type { ResultCardPreloads } from "./result-card-preloads";
import type { ResultCardClickSuppression } from "./result-card-click-suppression";

const MOBILE_ACTION_SHEET_DISMISS_ARM_DELAY_MS = 180;

export interface ResultCardOverlaysContext extends Pick<
  ResultCardCore,
  | "commitState"
  | "getInputs"
  | "getMobileActionSheetOpenedAt"
  | "getState"
  | "setState"
> {
  readonly elements: Pick<ResultCardElements, "actionMenuTriggerRef">;
  readonly preloads: Pick<ResultCardPreloads, "reportInteractivePreloadError">;
  readonly suppression: Pick<
    ResultCardClickSuppression,
    "armUnderlyingClickSuppression"
  >;
}

/** Opens and closes the action menu, the template editor and the mobile action sheet of a result card. */
export function createResultCardOverlays(ctx: ResultCardOverlaysContext) {
  let mobileSheetTouchStartY: number | null = null;

  const closeActionMenu = () => {
    ctx.commitState({ isActionMenuOpen: false });
  };

  const openTemplateEditor = () => {
    void lazyResultCardTemplateEditor.load().catch((error) => {
      ctx.preloads.reportInteractivePreloadError(
        error,
        "result-card:preload-template-editor",
      );
    });
    ctx.commitState({
      isActionMenuOpen: false,
      isTemplateEditorOpen: true,
    });
  };

  const closeTemplateEditor = () => {
    ctx.commitState({ isTemplateEditorOpen: false });
  };

  /**
   * Mounts the action menu's root on the trigger's first hover or focus, in
   * the same task, so the trigger's press already finds it, as `LazyTooltip`
   * mounts its root.
   */
  const armActionMenu = () => {
    if (lazyResultCardActionMenu.getLoaded() == null) {
      void lazyResultCardActionMenu.load().catch((error) => {
        ctx.preloads.reportInteractivePreloadError(
          error,
          "result-card:preload-action-menu",
        );
      });
    }
    if (ctx.getState().isActionMenuArmed) {
      return;
    }
    const runSync = ctx.getInputs().flushSync;
    if (runSync != null) {
      runSync(() => ctx.setState({ isActionMenuArmed: true }));
    } else {
      ctx.setState({ isActionMenuArmed: true });
    }
  };

  /**
   * The trigger sits in the card's collapse footer and the card frame, so
   * its press must not also collapse, expand or open the card.
   */
  const handleActionMenuTriggerClick = (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    if (lazyResultCardActionMenu.getLoaded() == null) {
      armActionMenu();
      openActionMenu();
    }
  };

  /** The menu's `MenuTrigger` asked to open it. */
  const openActionMenu = () => {
    ctx.commitState({
      isActionMenuOpen: true,
      isTemplateEditorOpen: false,
      actionMenuTriggerElement: ctx.elements.actionMenuTriggerRef.current,
    });
  };

  const closeMobileActionSheet = () => {
    ctx.commitState({
      isMobileActionSheetOpen: false,
      mobileSheetDragOffset: 0,
    });
    mobileSheetTouchStartY = null;
  };

  const openMobileActionSheet = () => {
    if (lazyResultCardMobileActionSheet.getLoaded() == null) {
      void lazyResultCardMobileActionSheet.load().catch((error) => {
        ctx.preloads.reportInteractivePreloadError(
          error,
          "result-card:preload-mobile-action-sheet",
        );
      });
    }
    ctx.commitState({
      mobileSheetDragOffset: 0,
      isMobileActionSheetOpen: true,
    });
  };

  const handleMobileSheetBackdropPress = (
    event: MouseEvent<HTMLDivElement> | PointerEvent<HTMLDivElement>,
  ) => {
    if (event.target !== event.currentTarget) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (
      Date.now() - ctx.getMobileActionSheetOpenedAt() <
      MOBILE_ACTION_SHEET_DISMISS_ARM_DELAY_MS
    ) {
      return;
    }

    ctx.suppression.armUnderlyingClickSuppression();
    closeMobileActionSheet();
  };

  const handleMobileSheetBackdropPointerDown = (
    event: PointerEvent<HTMLDivElement>,
  ) => {
    if (event.target !== event.currentTarget) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  };

  const handleMobileSheetTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    mobileSheetTouchStartY = event.touches[0]?.clientY ?? null;
  };

  const handleMobileSheetTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const currentY = event.touches[0]?.clientY;
    if (mobileSheetTouchStartY == null || currentY == null) {
      return;
    }

    ctx.setState({
      mobileSheetDragOffset: Math.max(0, currentY - mobileSheetTouchStartY),
    });
  };

  const handleMobileSheetTouchEnd = () => {
    if (ctx.getState().mobileSheetDragOffset > 90) {
      closeMobileActionSheet();
      return;
    }

    ctx.setState({ mobileSheetDragOffset: 0 });
    mobileSheetTouchStartY = null;
  };

  return {
    closeActionMenu,
    openTemplateEditor,
    closeTemplateEditor,
    armActionMenu,
    handleActionMenuTriggerClick,
    openActionMenu,
    closeMobileActionSheet,
    openMobileActionSheet,
    handleMobileSheetBackdropPress,
    handleMobileSheetBackdropPointerDown,
    handleMobileSheetTouchStart,
    handleMobileSheetTouchMove,
    handleMobileSheetTouchEnd,
  };
}

export type ResultCardOverlays = ReturnType<typeof createResultCardOverlays>;
