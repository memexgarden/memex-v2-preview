import type { ReactNode } from "@/features/core/logic/react-types";

/**
 * Contract of the shared phone frame: the glass top bar (Back, title pill,
 * "…"), the glass bottom bar and the route bottom sheet. It is the in-app
 * browser's frame, used by every phone host: the in-app browser (website
 * view and trusted sidebar view) and the `/read` reader (web pages and PDFs).
 *
 * A host passes one `PhoneShellHostAdapter`; nothing in the frame, the
 * sidebar or the routes knows which host it runs in.
 */

/** Bottom bar actions, in the order a host lists them. */
export type PhoneShellActionId =
  "ask" | "transcript" | "notes" | "tools" | "search" | "tags" | "savePage";

export interface PhoneShellMenuItem {
  id: string;
  label: string;
  onSelect(): void;
}

/** Where the frame's bars are drawn for this host. */
type PhoneShellBarsPlacement =
  /** The frame draws its bars (reader; the trusted sidebar view). */
  | "shell"
  /** Another context draws the bars; the frame draws only the sheet. */
  | "none";

export interface PhoneShellHostAdapter {
  /** Shown in the title pill; null shows no pill text. */
  title: string | null;
  canGoBack: boolean;
  onBack(): void;
  /** Bottom bar actions in order. Actions a host cannot serve are left out. */
  actionIds: PhoneShellActionId[];
  /** Host items of the "…" sheet, shown above the frame's own items. */
  menuItems?: PhoneShellMenuItem[];
  /**
   * Opens Notes with the host's notes context (the reader's shared or
   * public notes source). Without it, Notes opens the current page's notes.
   */
  openNotes?(): void;
  openSummary?(): void;
  /** Content of the Tools sheet. Required when `actionIds` has 'tools'. */
  renderToolsSheet?: () => ReactNode;
  /** Default scope of the Search route; 'page' inside the reader and the in-app browser. */
  defaultSearchScope?: "page";
  barsPlacement?: PhoneShellBarsPlacement;
}

/**
 * What a document gives the frame and the sidebar, whatever its kind: a live
 * website or saved copy (through the page helper) or a PDF (in-process).
 * Everything above this contract stays the same for every document kind.
 */
export interface ReaderDocumentPagePart {
  /** The document's text (and HTML when it has one), for AI and full-text use. */
  extractPageContent(): Promise<{ text: string; html?: string }>;
  /** Anchors a highlight of this document and scrolls to it. */
  anchorAndScrollToSelector(options: { contentId: string }): Promise<void>;
}

/** Narrow windows use the same sheet as a touch phone. */
export const MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH = 640;

/**
 * Height the top bar covers over the document: an `icon-xl` button (2.75rem
 * on phones) with 0.5rem padding above and below, plus the safe area. A
 * document starts below it so the bar never covers its top.
 */
export const PHONE_SHELL_TOP_BAR_INSET =
  "calc(3.75rem + env(safe-area-inset-top, 0px))";

/** The phone app sets the variable on Memex pages; a browser has only `env`. */
export const BOTTOM_SAFE_AREA =
  "var(--memex-native-safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))";

/**
 * Space that content over the document's bottom edge leaves for the bottom
 * bar, plus the safe area. The bar is 0.75rem higher (a 3.5rem button with
 * 0.5rem padding above and below), and the content's own margin covers that.
 */
export const PHONE_SHELL_BOTTOM_BAR_INSET = `calc(3.75rem + ${BOTTOM_SAFE_AREA})`;

/** The same space inside a website, which can change the size of a rem. */
export const IN_PAGE_BOTTOM_BAR_INSET = `calc(60px + ${BOTTOM_SAFE_AREA})`;
