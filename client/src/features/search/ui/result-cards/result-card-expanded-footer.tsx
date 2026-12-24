import type { ReactNode } from "react";
import type { ResultCardViewMode } from "./logic-state";
import type { ResultCardShellLogic } from "./result-card-shell-logic";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { OverlayButton } from "@/features/core/ui/project-registry/overlay-button/overlay-button";
import { ChevronUpIcon } from "@/features/icons/ui";

type CollapseLogic = Pick<
  ResultCardShellLogic,
  "handleCollapseControlClick" | "handleCollapseControlKeyDown"
>;

/** Without a button it keeps the space free, because the whole footer collapses the card. */
export function ResultCardCollapseControl({
  hasCollapseButton,
  logic,
}: {
  hasCollapseButton: boolean;
  logic: CollapseLogic;
}) {
  if (!hasCollapseButton) {
    return <div aria-hidden="true" className="size-7.5 flex-none" />;
  }
  return (
    <LazyTooltip
      render={
        <OverlayButton
          size="icon-sm"
          aria-label="Collapse result card"
          aria-expanded={true}
          onClick={logic.handleCollapseControlClick}
        >
          <ChevronUpIcon />
        </OverlayButton>
      }
      content="Collapse"
    />
  );
}

export function ResultCardExpandedFooter({
  hasMedia,
  isOverlay,
  hasCollapseButton,
  logic,
  metadataFooter,
  viewMode,
}: {
  hasMedia: boolean;
  /** Floats over the end of the content instead of following it. */
  isOverlay: boolean;
  /** Without it, as on a phone, the whole footer is the button. */
  hasCollapseButton: boolean;
  logic: CollapseLogic;
  /** Already holds the collapse control; null shows only the control. */
  metadataFooter: ReactNode | null;
  viewMode: ResultCardViewMode | undefined;
}) {
  const className = cn(
    "flex items-end isolate z-8 cursor-pointer",
    isOverlay ? "absolute bottom-0 inset-x-0 w-auto" : "relative w-full",
  );
  const content = (
    <div
      className={cn(
        "relative z-1 flex w-full flex-wrap gap-1",
        metadataFooter == null ? "justify-center" : "justify-start",
      )}
    >
      {metadataFooter ?? (
        <ResultCardCollapseControl
          hasCollapseButton={hasCollapseButton}
          logic={logic}
        />
      )}
    </div>
  );
  if (hasCollapseButton) {
    return (
      <div
        role="presentation"
        data-testid="expanded-collapse-footer"
        data-result-card-interactive="true"
        onClick={logic.handleCollapseControlClick}
        // In line with the action buttons in the corner of the card. The card
        // itself has less padding around media.
        className={cn(
          className,
          "px-3",
          viewMode === "list" ? "-mb-1" : hasMedia ? "pb-3" : "pb-1",
        )}
      >
        {content}
      </div>
    );
  }
  return (
    <Button
      variant={metadataFooter == null && viewMode === "list" ? "link" : "ghost"}
      render={<div />}
      data-testid="expanded-collapse-footer"
      data-result-card-interactive="true"
      role="button"
      tabIndex={0}
      aria-label="Collapse result card"
      aria-expanded={true}
      onClick={logic.handleCollapseControlClick}
      onKeyDown={logic.handleCollapseControlKeyDown}
      className={cn(className, "overflow-hidden")}
    >
      {content}
    </Button>
  );
}
