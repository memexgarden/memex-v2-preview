/**
 * Round glass look of the mobile dashboard bars, taken from the T3 Code mobile
 * app (GlassSurface and ComposerSurface): a 75% surface fill, the border token
 * and the 0 6px 28px shadow at 15% black (35% in dark). Render it through
 * `GlassButton` and `GlassGroup` in `project-registry/overlay-button/glass`.
 * Reviewed: RX-06
 */
export const MOBILE_GLASS_ROUND_CLASS = "rounded-full before:rounded-full";
export const MOBILE_GLASS_TOP_SIZE_CLASS = "size-11 sm:size-11";
export const MOBILE_GLASS_BOTTOM_SIZE_CLASS = "size-14 sm:size-14";
export const MOBILE_GLASS_SURFACE_CLASS = `${MOBILE_GLASS_ROUND_CLASS} border-border bg-background/75 dark:bg-background/75 shadow-[0_6px_28px] shadow-black/15 dark:shadow-black/35 hover:bg-background/90 dark:hover:bg-background/90 backdrop-blur-xl backdrop-saturate-150`;

/** A 56px round glass icon button in the bottom bar, like T3's compose button. */
export const MOBILE_GLASS_BOTTOM_BUTTON_CLASS = `${MOBILE_GLASS_SURFACE_CLASS} ${MOBILE_GLASS_BOTTOM_SIZE_CLASS}`;
/** Icons in the bottom bar buttons are 24px, like T3's toolbar symbols. */
export const MOBILE_GLASS_BOTTOM_ICON_CLASS = "size-6";

/** A 44px round glass icon button in the top bar, a step smaller than the bottom bar. */
export const MOBILE_GLASS_TOP_BUTTON_CLASS = `${MOBILE_GLASS_SURFACE_CLASS} ${MOBILE_GLASS_TOP_SIZE_CLASS}`;
export const MOBILE_GLASS_TOP_ICON_CLASS = "size-5";
