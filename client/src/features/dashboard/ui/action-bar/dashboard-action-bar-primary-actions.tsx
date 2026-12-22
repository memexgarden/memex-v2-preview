import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { type SETTINGS_CONFIG } from "@app/common/features/users/types";
import {
  BotIcon,
  CommentIcon,
  HashIcon,
  HeartIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SearchIcon,
  Trash2Icon,
  AudioLinesIcon,
  XIcon,
} from "@/features/icons/ui";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { DashboardRoute } from "../../utils/event-router";
import type { DashboardDisplayContext } from "../../utils/action-bar-layout";
import { measureAddContentMenuPlacement } from "../../utils/action-bar-layout";
import type { DashboardActionBarLogic } from "../dashboard-action-bar-logic";
import { DashboardAddContentMenuPopout } from "./lazy-overlays";
import type { useDashboardImportProgress } from "./global-subscriptions";
import {
  ADD_CONTENT_FINISHED_IMPORT_DESCRIPTION,
  DashboardImportProgressButton,
} from "../import-progress-button";
import { getDashboardAddContentMenuItems } from "./dashboard-action-bar-add-content-menu-items";
import { getDashboardActionBarTooltips } from "./dashboard-action-bar-tooltips";
import type {
  DashboardActionMode,
  DashboardSidebarShellState,
} from "./dashboard-action-bar-types";

export const DashboardActionBarPrimaryActions = ({
  logic,
  state,
  displayContext,
  isMobileSidebarContext,
  activeMode,
  activeModes,
  activeRoute,
  canOpenSideColumn,
  showAskAction,
  searchFilterSidebar,
  sidebarShellState,
  shouldShowPrimaryActionButton,
  sidebarActionSize,
  sidebarActionFootprint,
  sidebarActionGlyph,
  tooltipPlacement,
  shortcutSettings,
  isPageSaved,
  pageHasNotes,
  dashboardImportProgress,
  addContentMenuTargetElement,
  setAddContentMenuTargetElement,
}: {
  logic: DashboardActionBarLogic;
  state: DashboardActionBarLogic["state"];
  displayContext: DashboardDisplayContext;
  isMobileSidebarContext: boolean;
  activeMode: DashboardActionMode;
  activeModes: DashboardActionMode[] | undefined;
  activeRoute: DashboardRoute | undefined;
  canOpenSideColumn: boolean;
  showAskAction: boolean;
  searchFilterSidebar:
    { isOpen: boolean; onToggleOpen: () => void } | undefined;
  sidebarShellState: DashboardSidebarShellState | undefined;
  shouldShowPrimaryActionButton: boolean;
  sidebarActionSize: "icon-xl" | "icon-sm";
  sidebarActionFootprint: string | undefined;
  sidebarActionGlyph: string | undefined;
  tooltipPlacement: "left" | "right";
  shortcutSettings: typeof SETTINGS_CONFIG.shortcuts;
  isPageSaved: boolean;
  pageHasNotes: boolean;
  dashboardImportProgress: ReturnType<typeof useDashboardImportProgress>;
  addContentMenuTargetElement: HTMLElement | null;
  setAddContentMenuTargetElement: (element: HTMLElement | null) => void;
}) => {
  const context = useUIContext();
  const activeModeSet = new Set(activeModes ?? [activeMode]);
  const isSplitMode = activeModeSet.has("search") && activeModeSet.has("ask");
  const splitModeRouteIsFocused =
    activeRoute === "search" || activeRoute === "agent-chat";
  const shouldShowActiveModeFallback =
    activeRoute != null || !isMobileSidebarContext;
  const searchIsActive =
    (activeRoute == null && shouldShowActiveModeFallback) ||
    (isSplitMode && splitModeRouteIsFocused)
      ? activeModeSet.has("search")
      : activeRoute === "search";
  const askIsActive =
    (activeRoute == null && shouldShowActiveModeFallback) ||
    (isSplitMode && splitModeRouteIsFocused)
      ? activeModeSet.has("ask")
      : activeRoute === "agent-chat";
  const notesIsActive = displayContext === "sidebar" && activeRoute === "notes";
  const transcriptIsActive =
    displayContext === "sidebar" && activeRoute === "transcript";
  const hoveredMode = state.hoveredMode;
  const isSavePageButtonHovered = state.isSavePageButtonHovered;
  const searchButtonShowsClose = isSplitMode && hoveredMode === "search";
  const askButtonShowsClose = isSplitMode && hoveredMode === "ask";
  const addContentMenuPlacement = measureAddContentMenuPlacement({
    displayContext,
    targetElement: addContentMenuTargetElement,
    isOpen: state.isAddContentMenuOpen,
  });
  const { closeActiveMobileSidebarRouteOnRepeat } = logic;
  const savePageButtonShowsDelete =
    sidebarShellState != null && isPageSaved && isSavePageButtonHovered;
  const SavePageButtonIcon = savePageButtonShowsDelete ? Trash2Icon : HeartIcon;
  const savePageButtonIconFill =
    !savePageButtonShowsDelete && isPageSaved ? "currentColor" : "none";
  const savePageButtonLabel = savePageButtonShowsDelete
    ? "Delete"
    : isPageSaved
      ? "Saved"
      : "Save page";
  const {
    savePageTooltip,
    tagPageTooltip,
    notesTooltip,
    searchTooltip,
    askTooltip,
  } = getDashboardActionBarTooltips({
    shortcutSettings,
    displayContext,
    canOpenSideColumn,
    savePageButtonShowsDelete,
    isPageSaved,
  });
  const handleAddContentButtonTrigger = () =>
    logic.triggerAddContentButton(dashboardImportProgress);
  const addContentMenuItems = getDashboardAddContentMenuItems(logic);
  return (
    <div
      className={cn(
        "flex flex-col items-center mt-4",
        displayContext === "sidebar" ? "gap-2" : "gap-3",
      )}
    >
      {searchFilterSidebar != null ? (
        <div
          data-dashboard-sidebar-toggle="true"
          className={cn(
            "flex items-center justify-center",
            sidebarActionFootprint ?? "size-10",
          )}
        >
          <LazyTooltip
            render={
              <Button
                onClick={searchFilterSidebar.onToggleOpen}
                variant={"ghost"}
                size="icon-xl"
                aria-label={
                  searchFilterSidebar.isOpen
                    ? "Collapse sidebar"
                    : "Expand sidebar"
                }
                aria-expanded={searchFilterSidebar.isOpen}
                data-search-filters-toggle="true"
                data-action-id="toggle-search-filters"
              >
                {searchFilterSidebar.isOpen ? (
                  <PanelLeftCloseIcon className="size-4.5 sm:size-4" />
                ) : (
                  <PanelLeftOpenIcon className="size-4.5 sm:size-4" />
                )}
              </Button>
            }
            side={tooltipPlacement}
            align="center"
            sideOffset={4}
            content={
              searchFilterSidebar.isOpen ? "Collapse sidebar" : "Expand sidebar"
            }
          />
        </div>
      ) : null}
      {shouldShowPrimaryActionButton &&
      sidebarShellState?.showSavePageAction !== false ? (
        <div
          data-sidebar-action="save"
          data-dashboard-add-content-import-anchor={
            sidebarShellState ? undefined : "true"
          }
          ref={sidebarShellState ? undefined : setAddContentMenuTargetElement}
          className={cn(
            "flex items-center justify-center",
            displayContext === "sidebar" && "order-1",
            sidebarShellState != null && sidebarActionFootprint != null
              ? sidebarActionFootprint
              : "size-8 min-w-8 min-h-8",
          )}
        >
          {sidebarShellState ? (
            <LazyTooltip
              render={
                <Button
                  onMouseEnter={() => logic.setSavePageButtonHovered(true)}
                  onMouseLeave={() => logic.setSavePageButtonHovered(false)}
                  onClick={(event) =>
                    logic.clickSavePageButton({
                      shiftKey: event.shiftKey,
                      showsDelete: savePageButtonShowsDelete,
                    })
                  }
                  variant={"ghost"}
                  size={sidebarActionSize}
                  aria-label={savePageButtonLabel}
                >
                  {
                    <SavePageButtonIcon
                      className={cn("shrink-0", sidebarActionGlyph)}
                      fill={savePageButtonIconFill}
                    />
                  }
                </Button>
              }
              side={tooltipPlacement}
              align="center"
              sideOffset={4}
              content={savePageTooltip}
            />
          ) : (
            <DashboardImportProgressButton
              progress={dashboardImportProgress}
              ariaLabel="Add content"
              finishedAriaDescription={ADD_CONTENT_FINISHED_IMPORT_DESCRIPTION}
              actionId="dashboard-add-content"
              tooltip={state.isAddContentMenuOpen ? undefined : "Add content"}
              tooltipPlacement={tooltipPlacement}
              onClick={handleAddContentButtonTrigger}
            />
          )}
        </div>
      ) : null}
      {!sidebarShellState && state.isAddContentMenuOpen && (
        <DashboardAddContentMenuPopout
          isOpen={state.isAddContentMenuOpen}
          targetElement={addContentMenuTargetElement}
          placement={addContentMenuPlacement}
          onClose={logic.closeAddContentMenu}
          items={addContentMenuItems}
        />
      )}
      {sidebarShellState ? (
        <div
          data-sidebar-action="tags"
          className={
            displayContext === "sidebar"
              ? "order-3 flex flex-col items-center"
              : "contents"
          }
        >
          <LazyTooltip
            render={
              <Button
                onClick={(event) =>
                  context.events.emitDetached({
                    type: "dashboardPageTagRequested",
                    targetElement: event.currentTarget as HTMLElement,
                  })
                }
                variant={"ghost"}
                size={sidebarActionSize}
                aria-label="Tag page"
              >
                <HashIcon className={cn("shrink-0", sidebarActionGlyph)} />
              </Button>
            }
            side={tooltipPlacement}
            align="center"
            sideOffset={4}
            content={tagPageTooltip}
          />
        </div>
      ) : null}
      {displayContext === "sidebar" && (
        <div
          data-dashboard-mode-toggle="true"
          data-sidebar-action="search"
          className={"order-0 flex flex-col items-center"}
        >
          <LazyTooltip
            render={
              <Button
                onMouseEnter={() => logic.setHoveredMode("search")}
                onMouseLeave={() => logic.setHoveredMode(null)}
                onClick={(event) =>
                  logic.clickModeButton("search", {
                    shiftKey: event.shiftKey,
                    showsClose: searchButtonShowsClose,
                  })
                }
                variant={"ghost"}
                size={sidebarActionSize}
                aria-label={
                  searchButtonShowsClose ? "Hide Search" : "My Library"
                }
                aria-pressed={searchIsActive}
              >
                {searchButtonShowsClose ? (
                  <XIcon className={cn("shrink-0", sidebarActionGlyph)} />
                ) : (
                  <SearchIcon className={cn("shrink-0", sidebarActionGlyph)} />
                )}
              </Button>
            }
            side={tooltipPlacement}
            align="center"
            sideOffset={4}
            content={searchButtonShowsClose ? "Hide Search" : searchTooltip}
          />
        </div>
      )}
      {showAskAction ? (
        <div
          data-dashboard-mode-toggle="true"
          data-sidebar-action="ask"
          className={
            displayContext === "sidebar"
              ? "order-4 flex flex-col items-center"
              : "contents"
          }
        >
          <LazyTooltip
            render={
              <Button
                onMouseEnter={() => logic.setHoveredMode("ask")}
                onMouseLeave={() => logic.setHoveredMode(null)}
                onClick={(event) =>
                  logic.clickModeButton("ask", {
                    shiftKey: event.shiftKey,
                    showsClose: askButtonShowsClose,
                  })
                }
                variant={"ghost"}
                size={sidebarActionSize}
                aria-label={askButtonShowsClose ? "Hide Ask AI" : "Ask AI"}
                aria-pressed={askIsActive}
              >
                {askButtonShowsClose ? (
                  <XIcon className={cn("shrink-0", sidebarActionGlyph)} />
                ) : (
                  <BotIcon className={cn("shrink-0", sidebarActionGlyph)} />
                )}
              </Button>
            }
            side={tooltipPlacement}
            align="center"
            sideOffset={4}
            content={askButtonShowsClose ? "Hide Ask AI" : askTooltip}
          />
        </div>
      ) : null}
      {sidebarShellState ? (
        <div
          data-sidebar-action="notes"
          className={
            displayContext === "sidebar"
              ? "order-2 flex flex-col items-center"
              : "contents"
          }
        >
          <LazyTooltip
            render={
              <Button
                onClick={() => {
                  if (closeActiveMobileSidebarRouteOnRepeat("notes")) {
                    return;
                  }
                  context.events.emitDetached({
                    type: "dashboardRouteRequested",
                    route: "notes",
                  });
                }}
                variant={"ghost"}
                size={sidebarActionSize}
                aria-label="Show notes"
                aria-pressed={notesIsActive}
              >
                <CommentIcon
                  className={cn(
                    "shrink-0",
                    sidebarActionGlyph,
                    pageHasNotes && "fill-current/30",
                  )}
                />
              </Button>
            }
            side={tooltipPlacement}
            align="center"
            sideOffset={4}
            content={notesTooltip}
          />
        </div>
      ) : null}
      {sidebarShellState?.canShowTranscript ? (
        <div
          data-sidebar-action="transcript"
          className={
            displayContext === "sidebar"
              ? "order-5 flex flex-col items-center"
              : "contents"
          }
        >
          <LazyTooltip
            render={
              <Button
                onClick={() => {
                  if (closeActiveMobileSidebarRouteOnRepeat("transcript")) {
                    return;
                  }
                  context.events.emitDetached({
                    type: "dashboardRouteRequested",
                    route: "transcript",
                    transcriptContent: sidebarShellState.transcriptContent,
                  });
                }}
                variant={"ghost"}
                size={sidebarActionSize}
                aria-label="Show transcript"
                aria-pressed={transcriptIsActive}
              >
                <AudioLinesIcon
                  className={cn("shrink-0", sidebarActionGlyph)}
                />
              </Button>
            }
            side={tooltipPlacement}
            align="center"
            sideOffset={4}
            content={"Transcript"}
          />
        </div>
      ) : null}
    </div>
  );
};
