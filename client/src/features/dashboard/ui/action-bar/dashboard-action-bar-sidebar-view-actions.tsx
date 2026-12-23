import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { BanIcon, BookOpenIcon, Columns2Icon } from "@/features/icons/ui";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { DashboardSidebarShellState } from "./dashboard-action-bar-types";

export const DashboardActionBarSidebarViewActions = ({
  sidebarShellState,
  sidebarActionSize,
  sidebarActionGlyph,
  tooltipPlacement,
}: {
  sidebarShellState: DashboardSidebarShellState;
  sidebarActionSize: "icon-xl" | "icon-sm";
  sidebarActionGlyph: string | undefined;
  tooltipPlacement: "left" | "right";
}) => {
  const context = useUIContext();
  return (
    <div className={"flex flex-col items-center gap-1.5"}>
      {sidebarShellState.canToggleSideBySide ? (
        <LazyTooltip
          render={
            <Button
              onClick={() =>
                context.events.emitDetached({
                  type: "dashboardSidebarDisplayModeToggleRequested",
                })
              }
              variant={"ghost"}
              size={sidebarActionSize}
              aria-label={
                sidebarShellState.displayMode === "overlay"
                  ? "Lock side-by-side view"
                  : "Use overlay view"
              }
            >
              {sidebarShellState.displayMode === "overlay" ? (
                <Columns2Icon className={cn("shrink-0", sidebarActionGlyph)} />
              ) : (
                <BookOpenIcon className={cn("shrink-0", sidebarActionGlyph)} />
              )}
            </Button>
          }
          side={tooltipPlacement}
          align="center"
          sideOffset={4}
          content={
            sidebarShellState.displayMode === "overlay"
              ? "Lock side-by-side view"
              : "Use overlay view"
          }
        />
      ) : null}
      {sidebarShellState.showBlockPageAction !== false ? (
        <LazyTooltip
          render={
            <Button
              onClick={() =>
                context.events.emitDetached({
                  type: "dashboardRouteRequested",
                  route: "settings",
                  settingsSearchQuery: "blocklist",
                })
              }
              variant={"ghost"}
              size={sidebarActionSize}
              aria-label="Block page"
            >
              <BanIcon className={cn("shrink-0", sidebarActionGlyph)} />
            </Button>
          }
          side={tooltipPlacement}
          align="center"
          sideOffset={4}
          content={"Block page"}
        />
      ) : null}
    </div>
  );
};
