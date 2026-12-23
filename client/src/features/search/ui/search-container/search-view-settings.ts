import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchResultEntity } from "../../types";
import type {
  SearchFilterCommitStateUpdates,
  SearchFilterSearchMode,
} from "./search-logic-types";
import type { SearchDashboardPersistence } from "./search-dashboard-persistence";
import { DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY } from "../../storage/search-storage";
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
  readonly runtime: Pick<SearchLogicRuntime, "summaryRequest">;
  readonly handleSelectSummary: (entity: SearchResultEntity) => Promise<void>;
  readonly handleSelect: (entity: SearchResultEntity) => void;
  readonly applySearchFilterUpdates: (
    updates: SearchFilterCommitStateUpdates,
    options?: {
      beforeSearch?: () => Promise<void>;
      resetSelectionView?: boolean;
      runSearch?: () => Promise<void>;
      searchMode?: SearchFilterSearchMode;
    },
  ) => Promise<void>;
  readonly persist: () => Pick<
    SearchDashboardPersistence,
    | "persistDashboardGridMaxColumnCount"
    | "reportDashboardPreferenceSaveFailure"
    | "shouldPersistDashboardResultViewMode"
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

    ctx.runtime.summaryRequest.cancel();
    ctx.setState({
      selectedReferenceMode,
      selectSummaryState: "pristine",
      selectSummaryError: null,
    });
  };

  const toggleResultPreviewMode = () => {
    ctx.setState({
      resultPreviewMode:
        ctx.getState().resultPreviewMode === "chunks"
          ? "original-content"
          : "chunks",
    });
  };

  const selectResultEntity = async (entity: SearchResultEntity) => {
    if (ctx.getState().selectedReferenceMode === "summary") {
      await ctx.handleSelectSummary(entity);
      return;
    }

    ctx.runtime.summaryRequest.cancel();
    ctx.setState({
      selectSummaryState: "pristine",
      selectSummaryError: null,
    });
    ctx.handleSelect(entity);
  };

  const setSortBy = async (sortBy?: "date-asc" | "date-desc") => {
    if (ctx.getState().isSharedSortLocked) {
      return;
    }

    await ctx.applySearchFilterUpdates({ sortBy });
  };

  const setViewMode = (viewMode: "list" | "grid") => {
    if (ctx.getState().viewMode === viewMode) {
      return;
    }
    ctx.setState({ viewMode });
    if (
      ctx.getInputs().displayContext === "dashboard" &&
      ctx.getInputs().persistDashboardViewMode !== false
    ) {
      void ctx.deps.bgModules.dashboard
        .persistStateCachePatch({
          search: {
            viewMode,
          },
        })
        .catch(ctx.persist().reportDashboardPreferenceSaveFailure);
    }
    if (ctx.persist().shouldPersistDashboardResultViewMode()) {
      void ctx.deps.bgModules.dashboard
        .setPersistedValue(DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY, viewMode)
        .catch(ctx.persist().reportDashboardPreferenceSaveFailure);
    }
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
    selectResultEntity,
    setSortBy,
    setViewMode,
    setGridMaxColumnCount,
    showNotes,
    hideNotes,
  };
}

export type SearchViewSettings = ReturnType<typeof createSearchViewSettings>;
