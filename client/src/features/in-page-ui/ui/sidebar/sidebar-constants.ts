export const SIDEBAR_MIN_WIDTH = 410;
/** The floating panel's width; `w-105` in sidebar-frame.tsx draws it. */
export const FLOATING_SIDEBAR_WIDTH_PX = 420;

export const ACTION_BAR_TOOLTIP_OFFSET_PX = 19;

export const DEFAULT_RIBBON_CLOSE_DELAY_MS = 500;
export const DEFAULT_SHORTCUT_SAVE_RIBBON_VISIBLE_MS = 2000;
export const ACTION_RIBBON_DROP_CLICK_SUPPRESSION_MS = 300;
export const ACTION_RIBBON_DRAG_THRESHOLD_PX = 3;
export const ACTION_RIBBON_SETTLE_ANIMATION_MS = 150;

export interface ActionRibbonPointerEvent {
  button: number;
  pointerId: number;
  clientX: number;
  currentTarget: HTMLElement;
}
