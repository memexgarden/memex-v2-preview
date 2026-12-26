import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchFilterUpdates } from "./search-filter-updates";
import type { SearchDashboardPersistence } from "./search-dashboard-persistence";
import { clampSearchResultsGridColumnCount } from "./grid-layout";
import type {
  NotesListSourceContext,
  NotesSidebarSection,
} from "@/features/notes-list/types";
import { buildDirectReplyNotesStack } from "./search-annotation-result-logic";

/** What the view settings read and change in the SearchLogic. */
export interface SearchViewSettingsContext extends Pick<
  SearchLogicCore,
  "deps" | "events" | "getInputs" | "getState" | "setState"
> {
  readonly clearSummarySelection: () => void;
  readonly filterUpdates: () => Pick<
    SearchFilterUpdates,
    "applySearchFilterUpdatesEffect"
  >;
  readonly persist: () => Pick<
    SearchDashboardPersistence,
    "persistDashboardGridMaxColumnCount" | "persistDashboardViewMode"
  >;
}

/** The sort order, view mode, grid column limit, notes panel and result preview settings. */
export function createSearchViewSettings(ctx: SearchViewSettingsContext) {
  const setSelectedReferenceMode = (
    selectedReferenceMode: "chunk" | "summary",
  ) => {
    if (ctx.getState().selectedReferenceMode === selectedReferenceMode) {
      return;
    }

    ctx.clearSummarySelection();
    ctx.setState({ selectedReferenceMode });
  };

  const toggleResultPreviewMode = () => {
    ctx.setState({
      resultPreviewMode:
        ctx.getState().resultPreviewMode === "chunks"
          ? "original-content"
          : "chunks",
    });
  };

  const setSortBy = (sortBy?: "date-asc" | "date-desc"): Promise<void> =>
    runBoundaryEffect(
      Effect.suspend(() => {
        const state = ctx.getState();
        return state.isSharedSortLocked || state.sortBy === sortBy
          ? Effect.void
          : ctx.filterUpdates().applySearchFilterUpdatesEffect({ sortBy });
      }),
    );

  const setViewMode = (viewMode: "list" | "grid") => {
    if (ctx.getState().viewMode === viewMode) {
      return;
    }
    ctx.setState({ viewMode });
    ctx.persist().persistDashboardViewMode(viewMode);
    ctx.events.emitDetached({ type: "stateChanged", state: ctx.getState() });
    ctx.getInputs().events.emitDetached({
      type: "searchViewModeChanged",
      viewMode,
    });
  };

  const setGridMaxColumnCount = (gridMaxColumnCount: number) => {
    const nextGridMaxColumnCount =
      clampSearchResultsGridColumnCount(gridMaxColumnCount);

    if (ctx.getState().viewMode !== "grid") {
      setViewMode("grid");
    }

    if (ctx.getState().gridMaxColumnCount === nextGridMaxColumnCount) {
      return;
    }

    ctx.setState({ gridMaxColumnCount: nextGridMaxColumnCount });
    void ctx.deps.bgModules.searchPersistence.setGridMaxColumnCount(
      nextGridMaxColumnCount,
    );
    // The limit applies on every surface, so each surface keeps the
    // dashboard's copy for its first render in step.
    ctx.persist().persistDashboardGridMaxColumnCount(nextGridMaxColumnCount);
    ctx.events.emitDetached({ type: "stateChanged", state: ctx.getState() });
  };

  const showNotes = (
    contentId: string,
    sourceContext?: NotesListSourceContext,
    initialSidebarSection?: NotesSidebarSection,
  ) => {
    const currentStack = ctx.getState().notesContentViewStack ?? [];
    const directReplyStack =
      currentStack.length === 0
        ? buildDirectReplyNotesStack({
            contentId,
            referencesByContentEntityId:
              ctx.deps.globalLogic.state.referencesByContentEntityId,
          })
        : [contentId];
    const nextStack =
      currentStack[currentStack.length - 1] === contentId
        ? currentStack
        : [...currentStack, ...directReplyStack];
    ctx.setState({
      notesContentViewId: contentId,
      notesContentViewStack: nextStack,
      initialNotesSidebarSection: initialSidebarSection,
      notesSourceContextByContentEntityId: {
        ...ctx.getState().notesSourceContextByContentEntityId,
        ...(sourceContext ? { [contentId]: sourceContext } : {}),
      },
    });
  };

  const hideNotes = () => {
    const currentStack = ctx.getState().notesContentViewStack ?? [];
    if (currentStack.length > 1) {
      const nextStack = currentStack.slice(0, -1);
      ctx.setState({
        notesContentViewId: nextStack[nextStack.length - 1],
        notesContentViewStack: nextStack,
        initialNotesSidebarSection: undefined,
      });
      return;
    }

    ctx.setState({
      notesContentViewId: undefined,
      notesContentViewStack: [],
      initialNotesSidebarSection: undefined,
    });
  };

  return {
    setSelectedReferenceMode,
    toggleResultPreviewMode,
    setSortBy,
    setViewMode,
    setGridMaxColumnCount,
    showNotes,
    hideNotes,
  };
}

export type SearchViewSettings = ReturnType<typeof createSearchViewSettings>;
