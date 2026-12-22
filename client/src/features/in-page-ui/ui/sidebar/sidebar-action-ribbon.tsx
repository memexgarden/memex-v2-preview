import type { ReactNode, RefObject } from "react";
import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import type { useOverlay } from "@/features/core/ui/components/overlay";
import { Badge as SharedBadge } from "@/features/core/ui/coss/badge";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { CommentIcon, EllipsisIcon, SettingsIcon } from "@/features/icons";
import { SourceIcon } from "@/features/icons/source-icon";
import { ThemePreferenceSwitch } from "@/features/ui-theme/ui/theme-preference-switch";
import type { UIThemePreference } from "@/utils/ui-theme-bootstrap";
import type { SidebarLogicState } from "./logic-state";
import {
  isButtonSelected,
  type ActionRibbonButtonConfig,
  type ButtonConfig,
} from "./sidebar-button-config";
import { ACTION_BAR_TOOLTIP_OFFSET_PX } from "./sidebar-constants";
import type { SidebarLogic } from "./sidebar-logic";
import type { SidebarViewPlugin } from "./sidebar-view-plugin";

const ButtonLabelWithOptionalBadge = (props: {
  label: string;
  badgeCount?: number;
}) => {
  if (props.badgeCount == null) {
    return <>{props.label}</>;
  }

  return (
    <SharedBadge className={cn("inline-flex items-center min-w-0", undefined)}>
      <span>{props.label}</span>
      <SharedBadge
        className={cn(
          "inline-flex items-center justify-center min-w-3.5 h-3.5 box-border",
          undefined,
        )}
      >
        {props.badgeCount}
      </SharedBadge>
    </SharedBadge>
  );
};

// Reviewed: RX-10
const hoverSwap =
  "inline-grid items-center justify-center *:col-start-1 *:row-start-1 [&_[data-ribbon-hover-state=hover]]:opacity-0 [html[data-memex-hover-interactions]_button:hover_&>:not([data-ribbon-hover-state=hover])]:opacity-0 [html[data-memex-hover-interactions]_button:hover_&_[data-ribbon-hover-state=hover]]:opacity-100";

export const SidebarActionRibbon = ({
  ribbonConfigs,
  visibleRibbonOrder,
  actionRibbonOrder,
  autoHighlightRibbonControl,
  triggerPosition,
  portalRoot,
  ribbonRef,
  logic,
  viewLogic,
  state,
  isMoreMenuOpen,
  popoverOverlay,
  sidebarMenuButtonElement,
  currentThemePreference,
  setThemePreference,
  moreButtonConfigs,
  setRibbonAddTagsElement,
  setSidebarMenuButtonElement,
}: {
  ribbonConfigs: ActionRibbonButtonConfig[];
  visibleRibbonOrder: ActionRibbonButtonConfig["id"][];
  actionRibbonOrder: ActionRibbonButtonConfig["id"][];
  autoHighlightRibbonControl: ReactNode;
  triggerPosition: "top" | "bottom";
  portalRoot: HTMLElement | undefined;
  ribbonRef: RefObject<HTMLDivElement | null>;
  logic: SidebarLogic;
  viewLogic: SidebarViewPlugin;
  state: SidebarLogicState;
  isMoreMenuOpen: boolean;
  popoverOverlay: ReturnType<typeof useOverlay>;
  sidebarMenuButtonElement: HTMLElement | null;
  currentThemePreference: UIThemePreference;
  setThemePreference: (preference: UIThemePreference) => void;
  moreButtonConfigs: ButtonConfig[];
  setRibbonAddTagsElement: (element: HTMLButtonElement | null) => void;
  setSidebarMenuButtonElement: (element: HTMLButtonElement | null) => void;
}) => (
  <div
    ref={ribbonRef}
    data-testid="sidebar-ribbon"
    onMouseEnter={viewLogic.handleRibbonMouseEnter}
    onMouseLeave={viewLogic.handleRibbonMouseLeave}
    className={cn(
      "pointer-events-auto fixed right-0 z-1001 isolate m-0 box-border flex flex-row gap-1 p-2",
      "before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:origin-right before:border-l before:border-border before:bg-background",
      "motion-safe:before:transition-transform motion-safe:before:duration-200 motion-safe:before:ease-out motion-safe:starting:before:scale-x-0",
      "motion-safe:*:transition-opacity motion-safe:*:delay-75 motion-safe:*:duration-150 motion-safe:*:ease-out motion-safe:*:starting:opacity-0",
      triggerPosition === "bottom"
        ? "bottom-0 before:rounded-tl-xl before:border-t"
        : "top-0 before:rounded-bl-xl before:border-b",
    )}
  >
    {state.isAutoHighlightActive ? (
      <div className={"flex items-center px-4 py-0 "}>
        {autoHighlightRibbonControl}
      </div>
    ) : null}
    {ribbonConfigs.map((config, index) => (
      <div
        key={config.id}
        data-action-ribbon-id={config.id}
        aria-roledescription="draggable action"
        onPointerDown={(event) =>
          logic.pointerDownActionRibbonItem(
            event,
            config.id,
            actionRibbonOrder,
            visibleRibbonOrder,
          )
        }
        onPointerMove={logic.pointerMoveActionRibbonItem}
        onPointerUp={logic.endActionRibbonItemPointer}
        onPointerCancel={logic.endActionRibbonItemPointer}
        className="flex list-none cursor-grab touch-none active:cursor-grabbing"
      >
        <div>
          <LazyTooltip
            render={<span className="flex" />}
            portalContainer={portalRoot}
            placement={config.tooltipPlacement ?? "top"}
            sideOffset={ACTION_BAR_TOOLTIP_OFFSET_PX}
            content={config.tooltip}
          >
            <ButtonComponent
              variant="ghost"
              size={"sm"}
              onClick={(e) => logic.clickActionRibbonButton(e, config.onClick)}
              onMouseLeave={config.onMouseLeave}
              aria-label={config.ariaLabel ?? config.label}
              disabled={config.isDisabled}
              aria-pressed={
                state.mode === "sidebar" && isButtonSelected(config, state)
              }
              ref={
                config.id === "addTags"
                  ? setRibbonAddTagsElement
                  : config.label === "More" ||
                      config.icon === SettingsIcon ||
                      config.icon === EllipsisIcon
                    ? setSidebarMenuButtonElement
                    : undefined
              }
            >
              {config.ribbonIconNode}
              {config.hoverIcon != null ? (
                <span className={hoverSwap}>
                  <SourceIcon
                    icon={config.icon}
                    size="16px"
                    filled={config.iconFilled}
                  />
                  <span
                    className={"inline-flex items-center justify-center"}
                    data-ribbon-hover-state="hover"
                  >
                    <SourceIcon icon={config.hoverIcon} size="16px" />
                  </span>
                </span>
              ) : (
                (config.iconNode ?? (
                  <SourceIcon
                    icon={config.icon}
                    size="16px"
                    filled={config.iconFilled}
                  />
                ))
              )}
              {config.badgeCount != null ? (
                <ButtonLabelWithOptionalBadge
                  label={config.label}
                  badgeCount={config.badgeCount}
                />
              ) : config.hoverLabel != null ? (
                <span className={hoverSwap}>
                  <span>{config.label}</span>
                  <span
                    className="inline-flex items-center justify-center"
                    data-ribbon-hover-state="hover"
                  >
                    {config.hoverLabel}
                  </span>
                </span>
              ) : (
                config.label
              )}
            </ButtonComponent>
          </LazyTooltip>
          {config.label === "More" && isMoreMenuOpen && (
            <Popover {...popoverOverlay.rootProps} modal={false}>
              <PopoverPopup
                anchor={sidebarMenuButtonElement}
                {...popoverOverlay.positionProps}
                portalProps={popoverOverlay.portalProps}
                {...popoverOverlay.popupProps}
                {...popoverOverlay.focusProps}
                className={cn("min-w-45 flex flex-col", undefined)}
              >
                <div className={"flex justify-center pb-1.5 mb-1.5 border-b "}>
                  <ThemePreferenceSwitch
                    value={currentThemePreference}
                    onValueChange={setThemePreference}
                    className={"w-full"}
                  />
                </div>
                {moreButtonConfigs.map((moreConfig) => (
                  <ButtonComponent
                    key={moreConfig.label}
                    variant="ghost"
                    size={"sm"}
                    onClick={(e) => {
                      e.stopPropagation();
                      moreConfig.onClick(e);
                    }}
                    aria-pressed={
                      moreConfig.tab != null && moreConfig.tab === state.tab
                    }
                  >
                    <SourceIcon
                      icon={moreConfig.icon}
                      size="16px"
                      filled={moreConfig.iconFilled}
                      className={
                        moreConfig.icon === CommentIcon && moreConfig.iconFilled
                          ? "fill-current/30"
                          : undefined
                      }
                    />
                    {moreConfig.label}
                  </ButtonComponent>
                ))}
              </PopoverPopup>
            </Popover>
          )}
        </div>
      </div>
    ))}
  </div>
);
