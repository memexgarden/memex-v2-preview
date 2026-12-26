import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/features/core/ui/coss/alert";
import { AlertAction as AlertActions } from "@/features/core/ui/coss/alert";
import { Button } from "@/features/core/ui/coss/button";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import type {
  Placement,
  useOverlay,
} from "@/features/core/ui/components/overlay";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import type { McpConnectedProviders } from "@app/common/features/users/types";
import type { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import type { DashboardActionBarLogic } from "../dashboard-action-bar-logic";
import { getDashboardActionBarIntegrationMenuItems } from "./dashboard-action-bar-integration-menu-items";

export const DashboardActionBarIntegrationsPopover = ({
  popoverBinding,
  downloadTargetElement,
  logic,
  state,
  kindleImport,
  canUseKindleImport,
  shouldShowKindleImportAlert,
  tooltipPlacement,
  mcpConnectedProviders,
}: {
  popoverBinding: ReturnType<typeof useOverlay>;
  downloadTargetElement: HTMLElement;
  logic: DashboardActionBarLogic;
  state: DashboardActionBarLogic["state"];
  kindleImport: ReturnType<typeof useUICapabilities>["kindleImport"];
  canUseKindleImport: boolean;
  shouldShowKindleImportAlert: boolean;
  tooltipPlacement: Placement;
  mcpConnectedProviders: McpConnectedProviders | undefined;
}) => {
  const integrationMenuItems = getDashboardActionBarIntegrationMenuItems({
    logic,
    state,
    kindleImport,
    canUseKindleImport,
    shouldShowKindleImportAlert,
    tooltipPlacement,
    mcpConnectedProviders,
  });
  return (
    <Popover {...popoverBinding.rootProps} modal={false}>
      <PopoverPopup
        anchor={downloadTargetElement}
        {...popoverBinding.positionProps}
        portalProps={popoverBinding.portalProps}
        {...popoverBinding.popupProps}
        {...popoverBinding.focusProps}
        style={{
          width: shouldShowKindleImportAlert ? 280 : 220,
        }}
      >
        <div aria-label={"Integrations"}>
          {shouldShowKindleImportAlert ? (
            <Alert role="status" variant="info" className={"flex flex-col"}>
              <AlertTitle>Kindle sync needs attention</AlertTitle>
              <AlertDescription>
                {state.kindleImportAttentionMessage}
              </AlertDescription>
              <AlertActions>
                {state.kindleImportAttentionKind === "unmatched" ? null : (
                  <Button
                    type="button"
                    onClick={() => {
                      void logic.startKindleImportLogin();
                    }}
                    variant={"default"}
                    size="sm"
                  >
                    {<>Reconnect</>}
                  </Button>
                )}
                <Button
                  type="button"
                  onClick={() => {
                    logic.dismissKindleImportAlert();
                  }}
                  variant={"outline"}
                  size="sm"
                >
                  {<>Dismiss</>}
                </Button>
              </AlertActions>
            </Alert>
          ) : null}
          {integrationMenuItems.map((item, index) => (
            <LazyTooltip
              render={
                <Button
                  key={item.id ?? index}
                  variant="ghost"
                  disabled={item.disabled}
                  aria-label={item.ariaLabel}
                  title={item.title}
                  data-testid={item.testId}
                  onClick={item.onClick}
                  aria-pressed={item.selected}
                  className="w-full justify-start"
                  render={
                    item.href ? (
                      // oxlint-disable-next-line jsx-a11y/anchor-has-content -- Base UI Button injects its children into the render anchor
                      <a
                        href={item.href}
                        target={item.target}
                        rel={item.rel}
                        aria-label={item.ariaLabel ?? item.title}
                      />
                    ) : undefined
                  }
                >
                  <>
                    {item.iconComponent ??
                      (item.icon ? (
                        <SourceIcon
                          icon={item.icon}
                          originalImage={item.iconOriginalImage}
                          className="size-4.5! sm:size-4! object-contain"
                        />
                      ) : null)}
                    <span>{item.content ?? item.label}</span>
                    {item.endAdornment}
                  </>
                </Button>
              }
              disabled={!item.tooltipContent}
              key={item.id ?? index}
              side="top"
              align="center"
              sideOffset={4}
              content={item.tooltipContent}
            />
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
};
