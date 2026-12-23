import type { ResultCardNotesAction } from "./result-card-types";
import type { CardMouseEvent, CardPointerEvent } from "./shell-event-types";
import type { ResultCardActions, ResultCardViewMode } from "./logic-state";
import { SearchResultEntity } from "../search-container/logic";
import {
  ResultCardSelectionShortcut,
  type ResultCardSelectionModeSource,
} from "./selection-mode";
import { type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { OverlayButton } from "@/features/core/ui/project-registry/overlay-button/overlay-button";
import { MenuTrigger } from "@/features/core/ui/components/responsive-menu";
import { ResultCardShellLogic } from "./result-card-shell-logic";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { ResultCardNotesButton } from "./note-presence";
import { EllipsisIcon } from "@/features/icons/ui";

export const buildResultCardFooterControls = ({
  footerOverride,
  hideMetadataFooter,
  effectiveDisableActions,
  hasDashboardActionSheet,
  displayContext,
  canShowNotesAction,
  resultActions,
  selectionMode,
  isMultiSelected,
  isTouchDevice,
  handleSelectShortcutPointerDown,
  handleSelectShortcutClick,
  notesAction,
  handleNotesShortcutPointerDown,
  handleNotesShortcutClick,
  actionMenuHandle,
  handleActionMenuTriggerClick,
  setActionMenuTriggerElement,
  actionMenuAriaLabel,
  armActionMenu,
  viewMode,
  shouldRenderDatePillInMetadataFooterForList,
  datePill,
  entity,
  savingStatusPill,
  isAnnotationEditing,
  afterTags,
  footerHeader,
  footerActions,
}: {
  footerOverride: ReactNode;
  hideMetadataFooter: boolean;
  effectiveDisableActions: boolean | undefined;
  hasDashboardActionSheet: boolean;
  displayContext: "overlay-select" | "dashboard" | "sidebar" | undefined;
  canShowNotesAction: boolean;
  resultActions: ResultCardActions | undefined;
  selectionMode: ResultCardSelectionModeSource | undefined;
  isMultiSelected: boolean | undefined;
  isTouchDevice: boolean;
  handleSelectShortcutPointerDown: (
    event: CardPointerEvent<HTMLButtonElement>,
  ) => void;
  handleSelectShortcutClick: (event: CardMouseEvent<HTMLButtonElement>) => void;
  notesAction: ResultCardNotesAction;
  handleNotesShortcutPointerDown: (
    event: PointerEvent<HTMLButtonElement>,
  ) => void;
  handleNotesShortcutClick: (event: MouseEvent<HTMLButtonElement>) => void;
  actionMenuHandle: ResultCardShellLogic["actionMenuHandle"];
  handleActionMenuTriggerClick: (event: CardMouseEvent<HTMLElement>) => void;
  setActionMenuTriggerElement: (element: HTMLElement | null) => void;
  actionMenuAriaLabel: string;
  armActionMenu: () => void;
  viewMode: ResultCardViewMode | undefined;
  shouldRenderDatePillInMetadataFooterForList: boolean;
  datePill: ReactNode;
  entity: SearchResultEntity;
  savingStatusPill: ReactNode;
  isAnnotationEditing: boolean | undefined;
  afterTags: ReactNode;
  footerHeader: ReactNode;
  footerActions: ReactNode;
}) => {
  // The select buttons and the action cluster follow the selection mode
  // themselves, so entering or leaving it renders only them.
  const canShowFooterActions =
    footerOverride == null && !hideMetadataFooter && !effectiveDisableActions;
  const shouldShowFooterMoreButton =
    canShowFooterActions && !hasDashboardActionSheet;
  const shouldShowFooterNotesButton =
    canShowFooterActions &&
    (!hasDashboardActionSheet || displayContext === "dashboard") &&
    canShowNotesAction;
  const shouldShowFooterSelectionShortcut =
    (shouldShowFooterMoreButton || shouldShowFooterNotesButton) &&
    resultActions?.toggleSelection != null;
  const shouldShowFooterActionCluster =
    shouldShowFooterMoreButton ||
    shouldShowFooterSelectionShortcut ||
    shouldShowFooterNotesButton;
  const selectionShortcutProps = {
    selectionMode,
    isMultiSelected: isMultiSelected === true,
    showsOnlyWhileSelecting: hasDashboardActionSheet,
    onPointerDown: isTouchDevice ? handleSelectShortcutPointerDown : undefined,
    onClick: handleSelectShortcutClick,
    buttonVariant: "outline" as const,
  };
  const shouldShowAnnotationNotesShortcut = false;
  const shouldKeepNotesShortcutVisible = false;
  const footerNotesButton = shouldShowFooterNotesButton ? (
    <ResultCardNotesButton
      {...notesAction}
      onPointerDown={isTouchDevice ? handleNotesShortcutPointerDown : undefined}
      onClick={handleNotesShortcutClick}
      buttonVariant="outline"
    />
  ) : null;
  const footerMoreButton = shouldShowFooterMoreButton ? (
    <LazyTooltip
      render={
        <MenuTrigger
          handle={actionMenuHandle}
          onClick={handleActionMenuTriggerClick}
          render={
            <OverlayButton
              size="icon-sm"
              ref={setActionMenuTriggerElement}
              aria-label={actionMenuAriaLabel}
            >
              <EllipsisIcon />
            </OverlayButton>
          }
        />
      }
      onPointerEnter={armActionMenu}
      onFocus={armActionMenu}
      content={"Actions"}
    />
  ) : null;
  const footerSelectionButton = shouldShowFooterSelectionShortcut ? (
    <ResultCardSelectionShortcut {...selectionShortcutProps} />
  ) : null;
  const shouldRenderDatePillInMetadataFooter =
    viewMode !== "list" || shouldRenderDatePillInMetadataFooterForList;
  const footerDatePill =
    shouldRenderDatePillInMetadataFooter && datePill != null ? (
      entity.type === "annotation" ? (
        <span className="inline-flex invisible group-hover/result-card:visible group-focus-within/result-card:visible">
          {datePill}
        </span>
      ) : (
        datePill
      )
    ) : null;
  const leadingMetadataFooterContent =
    viewMode === "list"
      ? shouldRenderDatePillInMetadataFooterForList
        ? footerDatePill
        : null
      : (savingStatusPill ?? footerDatePill);
  const hasMetadataFooterContent =
    !hideMetadataFooter &&
    !(isAnnotationEditing && entity.type === "annotation") &&
    Boolean(
      leadingMetadataFooterContent ||
      afterTags ||
      footerHeader ||
      footerActions ||
      footerOverride,
    );
  return {
    shouldShowFooterSelectionShortcut,
    shouldShowFooterActionCluster,
    selectionShortcutProps,
    footerNotesButton,
    footerMoreButton,
    footerSelectionButton,
    leadingMetadataFooterContent,
    hasMetadataFooterContent,
  };
};
