export type { ContextSidebarShellProps } from "./ui";

/**
 * One duration and easing for everything that moves when the docked sidebar
 * folds: the sidebar panel and the result cards. Tailwind needs the classes
 * as literal strings, so the duration is written twice and must match.
 */
export const SIDEBAR_TRANSITION_MS = 200;
export const SIDEBAR_TRANSITION_CLASS = "duration-200 ease-linear";
