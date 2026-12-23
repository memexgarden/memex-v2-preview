import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import { ChevronLeftIcon, PanelLeftIcon, XIcon } from "@/features/icons/ui";
import type { SidebarViewPlugin } from "./sidebar-view-plugin";

export const MobileBrowserTopBarLeftAction = ({
  onBack,
}: {
  onBack: () => void;
}) => (
  <div className={"flex items-center gap-1 min-w-0"}>
    <LazyTooltip
      render={
        <ButtonComponent
          variant="outline"
          size={"sm"}
          aria-label={"Back"}
          onClick={(event) => {
            event.stopPropagation();
            onBack();
          }}
        >
          {<ChevronLeftIcon size="16px" className="shrink-0" />}
        </ButtonComponent>
      }
      side="top"
      align="center"
      sideOffset={4}
      content={"Back"}
    />
  </div>
);

export const MobileBrowserTopBarRightAction = ({
  isMobileBrowserSidebarHidden,
  viewLogic,
}: {
  isMobileBrowserSidebarHidden: boolean;
  viewLogic: SidebarViewPlugin;
}) => (
  <div className={"flex items-center gap-1 min-w-0"}>
    <LazyTooltip
      render={
        <ButtonComponent
          variant="outline"
          size={"sm"}
          aria-label={
            isMobileBrowserSidebarHidden ? "Open actions" : "Close actions"
          }
          onClick={(event) => {
            event.stopPropagation();
            viewLogic.toggleMobileActionSidebarFromTopBar(
              isMobileBrowserSidebarHidden,
            );
          }}
        >
          {isMobileBrowserSidebarHidden ? (
            <PanelLeftIcon size="16px" className="shrink-0" />
          ) : (
            <XIcon size="16px" className="shrink-0" />
          )}
        </ButtonComponent>
      }
      side="top"
      align="center"
      sideOffset={4}
      content={isMobileBrowserSidebarHidden ? "Open actions" : "Close actions"}
    />
  </div>
);
