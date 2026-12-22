import type {
  ResourceRowMenuAction,
  ResourceRowProps,
} from "@/features/core/ui/components/resource-row";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { SharedResourceGrantListItem } from "@app/common/features/sharing/types";
import type { ViewListItem } from "@app/common/features/views/types";

export type ResourcePickerRowType =
  | "folder"
  | "tag"
  | "view"
  | "content-scope"
  | "create-tag"
  | "create-folder"
  /** A plain choice, such as a domain or a named entity. */
  | "option";
export type ResourcePickerVariant = "default" | "filterSidebar";
export interface ResourcePickerRow {
  id: string;
  rowId: string;
  type: ResourcePickerRowType;
  title: string;
  subtitle?: string;
  searchText?: string;
  pinned?: boolean;
  depth?: number;
  /** A stock `Button` size for the row. Defaults from the row type. */
  size?: ResourceRowProps["size"];
  selected?: boolean;
  active?: boolean;
  /** The row the arrow keys reached. */
  highlighted?: boolean;
  /** The row element's `id`, for the search field's `aria-activedescendant`. */
  elementId?: string;
  disabled?: boolean;
  muted?: boolean;
  unread?: boolean;
  dragging?: boolean;
  dropTarget?: boolean;
  dropPosition?: "inside" | "before" | "after";
  dropDepth?: number;
  expanded?: boolean;
  empty?: boolean;
  allowDrag?: boolean;
  allowReorderHandle?: boolean;
  addChildActive?: boolean;
  view?: ViewListItem;
  tag?: TagEntity;
  writerGrants?: SharedResourceGrantListItem[];
  viewTagRows?: ResourcePickerRow[];
  menuActions?: ResourceRowMenuAction[];
  menuAriaLabel?: string;
  leadingIcon?: ResourceRowProps["leadingIcon"];
  leadingControl?: ResourceRowProps["leadingControl"];
  trailingContent?: ResourceRowProps["trailingContent"];
  hoverActions?: ResourceRowProps["hoverActions"];
  hideTrailingOnHover?: boolean;
  menuButtonPosition?: "beforeTrailing" | "afterTrailing";
  dataAttributes?: Record<string, string | undefined>;
  customContent?: ResourceRowProps["title"];
}
