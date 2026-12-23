import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import type { Placement } from "@/features/core/ui/components/overlay";
import { Badge as SharedBadge } from "@/features/core/ui/coss/badge";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { KeyDisplay } from "@/features/core/ui/components/key-display";
import { Spinner as LoadingIndicator } from "@/features/core/ui/coss/spinner";
import {
  AudioLinesIcon,
  BanIcon,
  BotIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CommentIcon,
  HashIcon,
  HeartIcon,
  SearchIcon,
  SettingsIcon,
  Trash2Icon,
  XIcon,
} from "@/features/icons/ui";
import type { IconSource } from "@/features/icons/types";
import type { ReaderSidebarContent } from "@/features/reader-sidebar/types";
import type { ShortcutActionId } from "@app/common/features/users/types";
import type { SidebarLogicDependencies } from "./logic-state";
import type { ActionRibbonButtonConfig } from "./sidebar-button-config";
import type { Mode } from "./sidebar-logic";
import type { SidebarViewPlugin } from "./sidebar-view-plugin";

export const buildActionRibbonButtonConfigs = ({
  isDeletePendingForCurrentPage,
  isPageSaved,
  shouldShowSaveDeleteAffordance,
  getTooltip,
  getStaticTooltip,
  getSearchTooltip,
  getAskTooltip,
  actionBarTooltipPlacement,
  isPageScopedActionDisabled,
  viewLogic,
  isAutoTagging,
  tagCount,
  tagsCountLabel,
  hasTags,
  isTagPickerOpen,
  mode,
  shouldShowTranscriptAction,
  transcriptReaderContent,
  hasNotes,
  totalNotesLabel,
  noteCount,
  isContentViewerRoute,
  events,
  isSidebarMenuOpen,
  isMobile,
  isMoreMenuOpen,
}: {
  isDeletePendingForCurrentPage: boolean;
  isPageSaved: boolean;
  shouldShowSaveDeleteAffordance: boolean;
  getTooltip: (
    label: string,
    shortcutId?: ShortcutActionId,
    bottomLine?: ReactNode,
  ) => ReactNode;
  getStaticTooltip: (label: string) => string | undefined;
  getSearchTooltip: () => ReactNode;
  getAskTooltip: () => ReactNode;
  actionBarTooltipPlacement: Placement;
  isPageScopedActionDisabled: boolean;
  viewLogic: SidebarViewPlugin;
  isAutoTagging: boolean;
  tagCount: number;
  tagsCountLabel: string;
  hasTags: boolean;
  isTagPickerOpen: boolean;
  mode: Mode;
  shouldShowTranscriptAction: boolean;
  transcriptReaderContent: ReaderSidebarContent | undefined;
  hasNotes: boolean;
  totalNotesLabel: string | null;
  noteCount: number;
  isContentViewerRoute: boolean;
  events: SidebarLogicDependencies["events"];
  isSidebarMenuOpen: boolean;
  isMobile: boolean;
  isMoreMenuOpen: boolean;
}): ActionRibbonButtonConfig[] => [
  {
    id: "savePage",
    icon: isDeletePendingForCurrentPage ? Trash2Icon : HeartIcon,
    iconFilled: !isDeletePendingForCurrentPage && isPageSaved,
    hoverIcon: shouldShowSaveDeleteAffordance ? Trash2Icon : undefined,
    hoverLabel: shouldShowSaveDeleteAffordance ? "Delete" : undefined,
    hoverIconColor: shouldShowSaveDeleteAffordance ? "error" : undefined,
    sharedFooterIcon: shouldShowSaveDeleteAffordance ? Trash2Icon : undefined,
    sharedFooterAriaLabel: shouldShowSaveDeleteAffordance
      ? "Delete"
      : undefined,
    sharedFooterTooltip: shouldShowSaveDeleteAffordance
      ? getTooltip("Delete", "savePage")
      : undefined,
    hideSharedFooterLabel: shouldShowSaveDeleteAffordance,
    label: isDeletePendingForCurrentPage
      ? "Delete"
      : isPageSaved
        ? "Saved"
        : "Save",
    ariaLabel:
      !isDeletePendingForCurrentPage && !isPageSaved ? "Save Page" : undefined,
    tooltip: getTooltip(
      isDeletePendingForCurrentPage
        ? "Delete"
        : isPageSaved
          ? "Saved"
          : "Save Page",
      "savePage",
      !isDeletePendingForCurrentPage && !isPageSaved ? (
        <span className={cn("inline-flex items-center gap-1.5", undefined)}>
          <span>+</span>
          <KeyDisplay keys={["Shift"]} />
          <span>for all open tabs</span>
        </span>
      ) : undefined,
    ),
    tooltipPlacement: actionBarTooltipPlacement,
    isDisabled: isPageScopedActionDisabled,
    onMouseLeave: () => viewLogic.setSuppressSaveDeleteHover(false),
    onClick: (event) =>
      viewLogic.handleSavePageClick({
        shiftKey: event.shiftKey,
        isPageSaved,
        isDeletePendingForCurrentPage,
      }),
    iconColor: isDeletePendingForCurrentPage
      ? "error"
      : isPageSaved
        ? "brand"
        : undefined,
  },
  {
    id: "addTags",
    icon: HashIcon,
    ribbonIconNode: isAutoTagging ? (
      <LoadingIndicator />
    ) : tagCount > 0 ? (
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex items-center justify-center min-w-5.5 h-5.5 py-0 px-1 box-border",
          undefined,
        )}
      >
        {tagsCountLabel}
      </span>
    ) : undefined,
    label: "Tags",
    ariaLabel: "Add Tags",
    iconColor: hasTags ? "brand" : undefined,
    tooltip: getTooltip(
      isAutoTagging ? "Auto-tagging this page…" : "Add tags to page",
      "addTag",
      <span className={cn("inline-flex items-center gap-1.5", undefined)}>
        <span>+</span>
        <KeyDisplay keys={["Shift"]} />
        <span>for auto-tagging rules</span>
      </span>,
    ),
    tooltipPlacement: actionBarTooltipPlacement,
    isDisabled: isPageScopedActionDisabled,
    onClick: (event) => viewLogic.openTagPickerFromFooter(event.shiftKey),
    active: isTagPickerOpen,
  },
  {
    id: "search",
    icon: SearchIcon,
    label: "Search",
    tooltip: getSearchTooltip(),
    tooltipPlacement: actionBarTooltipPlacement,
    onClick: (event) => viewLogic.openSearchFromFooter(event.shiftKey),
    tab: "search",
  },
  {
    id: "ask",
    icon: BotIcon,
    label: "Ask",
    tooltip: getAskTooltip(),
    tooltipPlacement: actionBarTooltipPlacement,
    onClick: (event) => viewLogic.openAskFromFooter(event.shiftKey),
    tab: "agent-chat",
  },
  ...(shouldShowTranscriptAction
    ? [
        {
          id: "transcript",
          icon: AudioLinesIcon,
          label: "Transcript",
          tooltip: getStaticTooltip("Transcript"),
          tooltipPlacement: actionBarTooltipPlacement,
          isDisabled: isPageScopedActionDisabled,
          onClick: () =>
            viewLogic.openReaderFromFooter(transcriptReaderContent),
          tab: "reader",
        } satisfies ActionRibbonButtonConfig,
      ]
    : []),
  {
    id: "notes",
    icon: CommentIcon,
    iconFilled: hasNotes,
    iconNode: hasNotes ? (
      <SharedBadge variant="outline" aria-hidden="true">
        {totalNotesLabel}
      </SharedBadge>
    ) : undefined,
    label: "Notes",
    ariaLabel: hasNotes ? `Notes (${noteCount})` : undefined,
    tooltip: getTooltip("Show notes", "showNotes"),
    tooltipPlacement: actionBarTooltipPlacement,
    isDisabled: isPageScopedActionDisabled,
    onClick: viewLogic.openNotesFromFooter,
    tab: "notes",
  },
  ...(!isContentViewerRoute
    ? [
        {
          id: "blockSite",
          icon: BanIcon,
          label: "",
          ariaLabel: "Block this site",
          tooltip: getStaticTooltip("Block this site"),
          tooltipPlacement: actionBarTooltipPlacement,
          onClick: () =>
            events.emitDetached({
              type: "sidebarOpen",
              route: "settings",
              settingsSearchQuery: "blocklist",
            }),
        } satisfies ActionRibbonButtonConfig,
      ]
    : []),
  {
    id: "settings",
    icon: SettingsIcon,
    label: "",
    ariaLabel: "Settings & help",
    tooltip: getStaticTooltip("Settings & help"),
    tooltipPlacement: actionBarTooltipPlacement,
    onClick: (event) => {
      event.stopPropagation();
      viewLogic.toggleSidebarMenu();
    },
    active: isSidebarMenuOpen,
  },
  {
    id: "hide",
    icon: XIcon,
    label: "",
    ariaLabel: "Hide Memex for this session",
    tooltip: getStaticTooltip("Hide Memex for this session"),
    tooltipPlacement: actionBarTooltipPlacement,
    onClick: viewLogic.hideForSession,
    excludedContexts: ["sidebar"],
  },
  ...(isMobile
    ? [
        {
          id: "more",
          icon: (mode === "sidebar"
            ? ChevronDownIcon
            : ChevronUpIcon) as IconSource,
          label: "More",
          tooltip: getStaticTooltip("More options"),
          tooltipPlacement: actionBarTooltipPlacement,
          onClick: (e: ReactMouseEvent) => {
            e.stopPropagation();
            viewLogic.toggleMoreMenuOrCloseSidebar();
          },
          active: isMoreMenuOpen || mode === "sidebar",
        } satisfies ActionRibbonButtonConfig,
      ]
    : []),
];
