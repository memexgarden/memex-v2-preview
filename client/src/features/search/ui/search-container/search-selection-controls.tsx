import {
  SearchSelectionController,
  useSearchSelectionValue,
} from "./selection-controller";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { useOverlay } from "@/features/core/ui/components/overlay";
import {
  Menu,
  MenuItem,
  MenuPopup,
} from "@/features/core/ui/components/responsive-menu";
import { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import { Button } from "@/features/core/ui/coss/button";
import { Dialog, DialogPopup } from "@/features/core/ui/coss/dialog";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { GlassButton } from "@/features/core/ui/project-registry/overlay-button/glass";
import type { DashboardViewType } from "@/features/dashboard/utils/get-dashboard-view-state";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import {
  BotIcon,
  CircleCheckIcon,
  CopyIcon,
  HashIcon,
  Trash2Icon,
  XIcon,
} from "@/features/icons";
import { SourceIcon } from "@/features/icons/source-icon";
import type { IconSource } from "@/features/icons/types";
import type {
  AriaRole,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  Ref,
} from "react";

type ListMenuItem = {
  content?: ReactNode;
  iconComponent?: ReactNode;
  id?: string;
  label: ReactNode;
  icon?: IconSource;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  selected?: boolean;
  testId?: string;
  role?: AriaRole;
  tooltipContent?: ReactNode;
  tooltipPlacement?: import("@/features/core/ui/components/overlay").Placement;
  endAdornment?: ReactNode;
  secondaryAction?: {
    ariaLabel: string;
    icon: IconSource;
    isDisabled?: boolean;
    onClick: (event: ReactMouseEvent<HTMLElement>) => void;
  };
  onClick: (event: ReactMouseEvent<HTMLElement>) => void;
};
const TagPicker = lazySurface(
  async () => (await import("@/features/tag-picker/ui")).TagPicker,
);
type SearchSelectionPrimaryActionProps = {
  selectionController: SearchSelectionController;
  isSharedSearchMode: boolean;
  useCompactLabel: boolean;
  multiSelectActionBtnRef?: Ref<HTMLButtonElement>;
  isInTopBar?: boolean;
  onOpen: (target: HTMLButtonElement) => void;
};
export const SearchSelectionPrimaryAction = ({
  selectionController,
  isSharedSearchMode,
  useCompactLabel,
  multiSelectActionBtnRef,
  isInTopBar,
  onOpen,
}: SearchSelectionPrimaryActionProps) => {
  const selectedCount = useSearchSelectionValue(
    selectionController,
    (selection) => selection.selectedContentIds.length,
  );
  const isSelectionViewActive = useSearchSelectionValue(
    selectionController,
    (selection) => selection.isSelectionViewActive,
  );
  if (isSharedSearchMode || selectedCount === 0) {
    return null;
  }
  const buttonProps = {
    ref: multiSelectActionBtnRef,
    onClick: (event: ReactMouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      if (event.currentTarget instanceof HTMLButtonElement) {
        onOpen(event.currentTarget);
      }
    },
    "aria-pressed": isSelectionViewActive,
  };
  return (
    <LazyTooltip
      placement={isInTopBar ? "bottom" : "top"}
      offset={4}
      content={"Selected content"}
      render={
        isInTopBar ? (
          <GlassButton size="top-bar" {...buttonProps} />
        ) : (
          <Button size="sm" variant="outline" {...buttonProps} />
        )
      }
    >
      {useCompactLabel ? String(selectedCount) : `${selectedCount} selected`}
    </LazyTooltip>
  );
};
type SearchSelectionOverlaysProps = {
  selectionController: SearchSelectionController;
  isSharedSearchMode: boolean;
  isMultiSelectActionMenuOpen: boolean;
  isMultiSelectTagPickerOpen: boolean;
  dashboardViewType?: DashboardViewType;
  multiSelectActionBtnRef: HTMLElement | null;
  shadowRoot?: ShadowRoot | null;
  onCloseActionMenu: () => void;
  onOpenTagPicker: () => void;
  onCloseTagPicker: () => void;
  onToggleSelectionView: () => void;
  onCopySelectedItems: () => void;
  onAddSelectedToAi: () => void;
  onDeleteSelectedEntities: () => void;
  onClearSelection: () => void;
  onAddTag: (tag: { id: string; name: string }) => void;
};
export const SearchSelectionOverlays = ({
  selectionController,
  isSharedSearchMode,
  isMultiSelectActionMenuOpen,
  isMultiSelectTagPickerOpen,
  dashboardViewType,
  multiSelectActionBtnRef,
  shadowRoot,
  onCloseActionMenu,
  onOpenTagPicker,
  onCloseTagPicker,
  onToggleSelectionView,
  onCopySelectedItems,
  onAddSelectedToAi,
  onDeleteSelectedEntities,
  onClearSelection,
  onAddTag,
}: SearchSelectionOverlaysProps) => {
  const selectedContentIds = useSearchSelectionValue(
    selectionController,
    (selection) => selection.selectedContentIds,
  );
  const selectedCount = selectedContentIds.length;
  const selectionTagPicker = (
    <TagPicker
      noPopout
      fullscreen={dashboardViewType === "mobilePhone"}
      onSelect={(tag) => {
        onAddTag(tag);
        onCloseTagPicker();
      }}
      onEscape={onCloseTagPicker}
      displayContext="searchFilters"
      contentIds={selectedContentIds}
    />
  );
  const isSelectionViewActive = useSearchSelectionValue(
    selectionController,
    (selection) => selection.isSelectionViewActive,
  );
  const multiSelectMenuItems: ListMenuItem[] = [
    {
      id: "show-selected",
      label: isSelectionViewActive ? "Show all" : "Show selected",
      icon: CircleCheckIcon,
      role: "menuitem",
      onClick: () => {
        onToggleSelectionView();
        onCloseActionMenu();
      },
    },
    {
      id: "copy-urls",
      label: "Copy",
      icon: CopyIcon,
      role: "menuitem",
      onClick: () => {
        onCopySelectedItems();
        onCloseActionMenu();
      },
    },
    {
      id: "add-tags",
      label: "Add Tags",
      icon: HashIcon,
      role: "menuitem",
      onClick: () => {
        onCloseActionMenu();
        onOpenTagPicker();
      },
    },
    {
      id: "add-to-ai",
      label: "Add to AI",
      icon: BotIcon,
      role: "menuitem",
      onClick: () => {
        onAddSelectedToAi();
        onCloseActionMenu();
      },
    },
    {
      id: "delete",
      label: "Delete",
      icon: Trash2Icon,
      role: "menuitem",
      onClick: () => {
        onDeleteSelectedEntities();
        onCloseActionMenu();
      },
    },
    ...(selectedCount > 0
      ? [
          {
            id: "clear-selection",
            label: "Clear Selection",
            icon: XIcon,
            role: "menuitem",
            onClick: () => {
              onCloseActionMenu();
              onClearSelection();
            },
          } satisfies ListMenuItem,
        ]
      : []),
  ];

  const isActionMenuOpen = !isSharedSearchMode && isMultiSelectActionMenuOpen;
  const searchOverlay3 = useResponsiveOverlay({
    kind: "menu",
    viewType: dashboardViewType ?? "desktop",
    isOpen: isActionMenuOpen,
    onClose: onCloseActionMenu,
    targetRef: multiSelectActionBtnRef,
    placement: "bottom-end",
    offset: 10,
    portalContainer: undefined,
  });

  const searchOverlay5 = useOverlay({
    kind: "dialog",
    deferClose: true,
    isOpen: !!(!isSharedSearchMode && isMultiSelectTagPickerOpen),
    onClose: onCloseTagPicker,
    portalContainer: shadowRoot ?? undefined,
    documentSurface: shadowRoot ? "injected" : "owned",
  });
  return (
    <>
      {isActionMenuOpen && (
        <Menu {...searchOverlay3.rootProps} modal={false}>
          <MenuPopup
            {...searchOverlay3.popupProps}
            {...searchOverlay3.focusProps}
            portalProps={searchOverlay3.portalProps}
            aria-label="Selection actions"
            anchor={multiSelectActionBtnRef}
            {...searchOverlay3.positionProps}
            style={{ width: undefined, height: undefined }}
          >
            {multiSelectMenuItems.map((item, index) => (
              <MenuItem
                aria-current={item.selected ? true : undefined}
                key={item.id ?? index}
                closeOnClick={false}
                disabled={item.disabled}
                data-testid={item.testId}
                onClick={item.onClick}
              >
                {item.iconComponent}
                {item.icon && <SourceIcon icon={item.icon} />}
                {item.label}
                {item.endAdornment}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      )}
      {!isSharedSearchMode && isMultiSelectTagPickerOpen && (
        <Dialog {...searchOverlay5.rootProps} {...searchOverlay5.modalProps}>
          <DialogPopup
            {...searchOverlay5.popupProps}
            {...searchOverlay5.focusProps}
            portalProps={searchOverlay5.portalProps}
            aria-label={"Add tags to selected content"}
            showCloseButton={false}
            className={cn(dashboardViewType === "mobilePhone" && "h-full")}
          >
            {dashboardViewType === "mobilePhone" ? (
              // The picker's list needs a height limit, or it renders every tag.
              <div className="relative min-h-0 flex-1">
                <div className="absolute inset-0">{selectionTagPicker}</div>
              </div>
            ) : (
              selectionTagPicker
            )}
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
};
