import type { ExtUIContextType } from "@/ui-scripts/types";
import type { ResourcePickerListProps } from "@/features/resource-picker/ui";
import type { TagPickerLogicProps } from "./tag-picker-logic-types";

export interface TagPickerProps extends Omit<
  TagPickerLogicProps,
  keyof ExtUIContextType
> {
  noPopout?: boolean;
  fullscreen?: boolean;
  fullscreenTitle?: string;
  hideFullscreenHeader?: boolean;
  fullscreenHeaderMode?: "back" | "rightClose";
  fullscreenFooterInset?: string;
  surfacePadding?: string;
  maxHeight?: string;
  autoFocusSearch?: boolean;
  /** The owner renders its own search field and add control; it drives the picker through `query`, `onQueryChange` and `onSearchHandleChange`. */
  hideSearchField?: boolean;
  /** The list spans its container's full width with no side or bottom inset. */
  edgeToEdgeList?: boolean;
  /**
   * The list has no scroll area of its own and scrolls with its container
   * (the filter sidebar). An inner scroll area without a height limit would
   * be the list's scroll element and its virtualizer would mount every row.
   */
  scrollsWithContainer?: boolean;
  /** The container's background, which the sticky search field repeats so it matches the surface around it. Defaults to the sidebar's. */
  stickySearchSurface?: "sidebar" | "popover" | "card";
  /** Row look of the list; `filterSidebar` indents the rows' content in the dashboard filter sidebar. */
  listVariant?: ResourcePickerListProps["variant"];
  searchPlaceholder?: string;
  includeBottomSafeArea?: boolean;
  allowAutoTagRuleActions?: boolean;
  onAddAutoTagRule?: (tagId: string) => void;
  onSurfaceElementChange?: (element: HTMLElement | null) => void;
  imageResolverBgModules?: ExtUIContextType["bgModules"];
}
