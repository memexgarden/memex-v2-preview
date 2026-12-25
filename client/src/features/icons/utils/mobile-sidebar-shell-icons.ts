import type { IconKeys } from "../types";

/**
 * Icons the mobile sidebar runtime inlines into its bundle, so the in-page
 * chrome paints them at once on any host page. Only file icons count here:
 * interface icons are Lucide components and need no file.
 * Every other icon loads on demand through the mobile asset proxy.
 */
export const MOBILE_SIDEBAR_SHELL_ICON_KEYS = [
  // Action ribbon trigger while the page is not saved.
  "memexLogo",
  // Save notification: Memex badge and the per-platform badges.
  "memexIconOnly",
  "twitterLogo",
  "tiktokLogo",
  "facebook",
  "instagramLogo",
  "linkedin",
  "reddit",
  // Tag picker on X posts.
  "xLogo",
  // The Reddit save button of the mobile page helper.
  "memexLogoBlack",
  // The Memex button on X videos and the video overlay.
  "memexLogoSolid",
] as const satisfies readonly IconKeys[];
