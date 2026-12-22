import type {
  AriaRole,
  HTMLAttributeAnchorTarget,
  MouseEvent,
  ReactNode,
} from "react";
import type { useOverlay } from "@/features/core/ui/components/overlay";
import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import {
  Menu,
  MenuPopup,
  MenuItem,
} from "@/features/core/ui/components/responsive-menu";
import type { ResourcePickerRow } from "@/features/resource-picker/types";
import type { IconSource } from "@/features/icons/types";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import type { ViewListItem } from "@app/common/features/views/types";
import type { TagPickerLogic } from "./tag-picker-logic";
import type { TagPickerLogicState } from "./tag-picker-logic-types";
import { TagPickerFavoriteAddPanel } from "./tag-picker-favorite-add-panel";

type ListMenuItem = {
  id?: string;
  label: ReactNode;
  content?: ReactNode;
  icon?: IconSource;
  iconComponent?: ReactNode;
  iconOriginalImage?: boolean;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  selected?: boolean;
  testId?: string;
  tooltipContent?: ReactNode;
  tooltipPlacement?: import("@/features/core/ui/components/overlay").Placement;
  endAdornment?: ReactNode;
  role?: AriaRole;
  href?: string;
  target?: HTMLAttributeAnchorTarget;
  rel?: string;
  onClick: (event: MouseEvent<HTMLElement>) => void;
};

const ResponsiveListMenu = lazySurface(
  async () =>
    (await import("@/features/core/ui/components/responsive-list-menu"))
      .ResponsiveListMenu,
);

// The items' actions run in logic.chooseFavoriteAddMenuItem.
const FAVORITE_ADD_MENU_ITEMS = [
  { id: "tag", label: "Tag" },
  { id: "folder", label: "Folder" },
  { id: "view", label: "View" },
] as const;

export function TagPickerMenuOverlays({
  state,
  logic,
  shadowRoot,
  isTouchMode,
  favoriteAddViews,
  shouldRenderFavoriteAddPopout,
  popoverOverlay1,
  menuOverlay1,
  rowMenu,
}: {
  state: TagPickerLogicState;
  logic: TagPickerLogic;
  shadowRoot: ShadowRoot | null | undefined;
  isTouchMode: boolean;
  favoriteAddViews: ViewListItem[];
  shouldRenderFavoriteAddPopout: boolean;
  popoverOverlay1: ReturnType<typeof useOverlay>;
  menuOverlay1: ReturnType<typeof useOverlay>;
  rowMenu: ResourcePickerRow | undefined;
}) {
  const rowMenuItems: ListMenuItem[] = (rowMenu?.menuActions ?? []).map(
    (action) => ({
      id: action.id,
      label: action.label,
      icon: action.icon,
      disabled: action.disabled,
      testId: action.testId,
      title: typeof action.tooltip === "string" ? action.tooltip : undefined,
      tooltipContent: action.tooltip,
      role: "menuitem",
      onClick: (event) => logic.runRowMenuItem(event, rowMenu, action),
    }),
  );

  return (
    <>
      {shouldRenderFavoriteAddPopout && state.favoriteAddMode !== "tag" ? (
        <Popover {...popoverOverlay1.rootProps} modal={false}>
          <PopoverPopup
            anchor={state.favoriteAddPopoutTarget ?? undefined}
            {...popoverOverlay1.positionProps}
            portalProps={popoverOverlay1.portalProps}
            {...popoverOverlay1.popupProps}
            {...popoverOverlay1.focusProps}
            className="w-70 overflow-hidden"
          >
            {state.favoriteAddMode ? (
              <TagPickerFavoriteAddPanel
                mode={state.favoriteAddMode}
                favoriteAddViews={favoriteAddViews}
                isTouchMode={isTouchMode}
                logic={logic}
              />
            ) : null}
          </PopoverPopup>
        </Popover>
      ) : null}
      {state.favoriteAddMenuTarget ? (
        <Menu {...menuOverlay1.rootProps} modal={false}>
          <MenuPopup
            anchor={state.favoriteAddMenuTarget ?? undefined}
            {...menuOverlay1.positionProps}
            portalProps={menuOverlay1.portalProps}
            {...menuOverlay1.popupProps}
            {...menuOverlay1.focusProps}
            {...menuOverlay1.menuPopupProps}
          >
            {FAVORITE_ADD_MENU_ITEMS.map((item) => (
              <MenuItem
                key={item.id}
                onClick={() => logic.chooseFavoriteAddMenuItem(item.id)}
              >
                {item.label}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
      {rowMenu != null ? (
        <ResponsiveListMenu
          isOpen
          items={rowMenuItems}
          targetRef={state.rowMenuTarget}
          placement="bottom-end"
          ariaLabel={rowMenu.menuAriaLabel ?? "Tag actions"}
          portalContainer={shadowRoot}
          onClose={logic.closeRowMenu}
        />
      ) : null}
    </>
  );
}
