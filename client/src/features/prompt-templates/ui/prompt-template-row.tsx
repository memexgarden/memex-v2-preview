import { useSyncExternalStore, type FC } from "react";
import { Badge } from "@/features/core/ui/coss/badge";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { ResourceRow } from "@/features/core/ui/components/resource-row";
import {
  getBrowserDeviceInfoSnapshot,
  getDefaultBrowserDeviceInfo,
  subscribeToBrowserDeviceInfo,
} from "@/features/ui-environment/device-info";
import {
  GripVerticalIcon,
  HeartIcon,
  SquarePenIcon,
  Trash2Icon,
} from "@/features/icons";
import type { PromptTemplateRowProps } from "./prompt-template-row-props";

export const PromptTemplateRow: FC<PromptTemplateRowProps> = ({
  template,
  isDefault,
  isSelected,
  hideActions,
  alwaysShowActions,
  canEdit,
  canReorder,
  showFavoriteAction,
  writesDisabled,
  dragOffset,
  isDragging,
  onSelect,
  onEdit,
  onDelete,
  onFavoriteToggle,
  onDragStart,
}) => {
  const tooltipDeviceInfo = useSyncExternalStore(
    subscribeToBrowserDeviceInfo,
    getBrowserDeviceInfoSnapshot,
    getDefaultBrowserDeviceInfo,
  );

  const shouldShowTemplateActions = !hideActions && (canReorder || canEdit);
  const shouldShowActions = shouldShowTemplateActions || showFavoriteAction;
  const favoriteLabel =
    template.isFavorite === true ? "Remove from favorites" : "Add to favorites";

  return (
    <ResourceRow
      data-template-id={template.id}
      itemType="option"
      role="treeitem"
      depth={0}
      title={template.title}
      leadingIcon={<span aria-hidden="true">{template.icon}</span>}
      active={isSelected}
      dragging={isDragging}
      style={{
        zIndex: isDragging ? 2 : undefined,
        transform: dragOffset !== 0 ? `translateY(${dragOffset}px)` : undefined,
      }}
      trailingContent={
        isDefault ? <Badge variant="outline">Default</Badge> : null
      }
      forceHoverActionsVisible={alwaysShowActions}
      hoverActions={
        shouldShowActions ? (
          <>
            {shouldShowTemplateActions && canReorder ? (
              <LazyTooltip
                delay={0}
                closeDelay={0}
                render={
                  <ButtonComponent
                    disabled={writesDisabled}
                    aria-label={"Reorder prompt template"}
                    onPointerDown={onDragStart}
                    onClick={(event) => event.stopPropagation()}
                    variant={"ghost"}
                    size="icon-xs"
                  >
                    <GripVerticalIcon />
                  </ButtonComponent>
                }
                disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
                disableHoverablePopup
                placement={"top"}
                offset={4}
                content={"Drag to reorder"}
              />
            ) : null}
            {showFavoriteAction ? (
              <LazyTooltip
                delay={0}
                closeDelay={0}
                render={
                  <ButtonComponent
                    disabled={writesDisabled}
                    aria-label={favoriteLabel}
                    aria-pressed={template.isFavorite === true}
                    onClick={(event) => {
                      event.stopPropagation();
                      onFavoriteToggle();
                    }}
                    variant={"ghost"}
                    size="icon-xs"
                  >
                    <HeartIcon
                      fill={
                        template.isFavorite === true ? "currentColor" : "none"
                      }
                    />
                  </ButtonComponent>
                }
                disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
                disableHoverablePopup
                placement={"top"}
                offset={4}
                content={favoriteLabel}
              />
            ) : null}
            {shouldShowTemplateActions && canEdit ? (
              <LazyTooltip
                delay={0}
                closeDelay={0}
                render={
                  <ButtonComponent
                    aria-label="Edit prompt template"
                    onClick={(event) => {
                      event.stopPropagation();
                      onEdit(event);
                    }}
                    variant={"ghost"}
                    size="icon-xs"
                  >
                    <SquarePenIcon />
                  </ButtonComponent>
                }
                disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
                disableHoverablePopup
                placement={"top"}
                offset={4}
                content={"Edit"}
              />
            ) : null}
            {shouldShowTemplateActions && canEdit ? (
              <LazyTooltip
                delay={0}
                closeDelay={0}
                render={
                  <ButtonComponent
                    disabled={writesDisabled}
                    aria-label="Delete prompt template"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete();
                    }}
                    variant={"ghost"}
                    size="icon-xs"
                  >
                    <Trash2Icon />
                  </ButtonComponent>
                }
                disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
                disableHoverablePopup
                placement={"top"}
                offset={4}
                content={"Delete"}
              />
            ) : null}
          </>
        ) : undefined
      }
      onClick={() => onSelect?.(template)}
    />
  );
};
