import type { ResultCardNotesAction } from "./result-card-types";
import type { ResultCardLogicState } from "./logic-state";
import type { ResultCardHoverControlsPlugin } from "./result-card-hover-controls-plugin";
import type { ResultCardViewMode } from "./logic-state";
import { type ListMenuItem } from "./action-menu-overlays";
import { LazyResultCardActionMenu } from "./lazy-overlays";
import { type ReactNode } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { ExtUIContextType } from "@/features/core/live/ui/types";
import { ResultCardShellLogic } from "./result-card-shell-logic";
import { ResultCardFooterControls } from "./note-presence";

export const ResultCardFooterActionCluster = ({
  viewMode,
  hoverControls,
  isSelected,
  state,
  hasDashboardActionSheet,
  notesAction,
  footerNotesButton,
  footerMoreButton,
  footerSelectionButton,
  actionMenuHandle,
  resultCardListMenuItems,
  shadowRoot,
  openActionMenu,
  logic,
  bgModules,
}: {
  viewMode: ResultCardViewMode | undefined;
  hoverControls: ResultCardHoverControlsPlugin;
  isSelected: boolean | undefined;
  state: ResultCardLogicState;
  hasDashboardActionSheet: boolean;
  notesAction: ResultCardNotesAction;
  footerNotesButton: ReactNode | null;
  footerMoreButton: ReactNode | null;
  footerSelectionButton: ReactNode | null;
  actionMenuHandle: ResultCardShellLogic["actionMenuHandle"];
  resultCardListMenuItems: ListMenuItem[];
  shadowRoot: ShadowRoot | undefined;
  openActionMenu: () => void;
  logic: ResultCardShellLogic;
  bgModules: ExtUIContextType["bgModules"] | undefined;
}) => (
  <div
    data-result-card-interactive={viewMode === "list" ? "true" : undefined}
    className={cn(
      "absolute flex items-center",
      viewMode === "list"
        ? "right-3 bottom-2 z-20 pointer-events-none max-sm:right-2 max-sm:bottom-1"
        : "bottom-4 right-4.5 z-10",
    )}
  >
    <ResultCardFooterControls
      hoverControls={hoverControls}
      mountsAtOnce={
        isSelected === true || state.isActionMenuOpen || hasDashboardActionSheet
      }
      notesAction={notesAction}
      notesButton={footerNotesButton}
    >
      {footerMoreButton}
      {footerSelectionButton}
    </ResultCardFooterControls>
    {viewMode === "list" && state.isActionMenuArmed && (
      <LazyResultCardActionMenu
        handle={actionMenuHandle}
        isOpen={state.isActionMenuOpen}
        items={resultCardListMenuItems}
        anchor={state.actionMenuTriggerElement}
        shadowRoot={shadowRoot}
        onOpen={openActionMenu}
        onClose={logic.closeActionMenu}
        errorHandling={bgModules?.errorHandling}
      />
    )}
  </div>
);
