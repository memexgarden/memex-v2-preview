import { Effect } from "effect";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchResultEntity } from "../../types";
import { normalizeErrorMessage } from "../utils/normalize-error-message";
import { searchWrite } from "./search-write";
import type { SearchResultDeletion } from "./search-result-deletion";
import type { ContentEntity } from "@app/common/features/page-interactions/types";

/** What the result selection reads and changes in the SearchLogic. */
export interface SearchResultSelectionContext extends Pick<
  SearchLogicCore,
  "deps" | "getInputs" | "getSignal" | "getState" | "plugins" | "setState"
> {
  readonly runtime: Pick<SearchLogicRuntime, "latestSearchId">;
  readonly getNavigableResults: () => SearchResultEntity[];
  readonly deletion: () => Pick<SearchResultDeletion, "deleteResults">;
  readonly addTag: (
    entityId: string,
    tagId: string,
    tagName: string,
  ) => Promise<void>;
}

/** Selects results by click, range and drag, and runs the actions on the selected results. */
export function createSearchResultSelection(ctx: SearchResultSelectionContext) {
  const getSelectionState = (
    state = ctx.getState(),
    props = ctx.getInputs(),
  ) => {
    if (props.selectionController != null) {
      return props.selectionController.getStateSnapshot();
    }

    return {
      selectedContentIds: state.selectedContentIds,
      selectedContentIdSet: new Set(state.selectedContentIds),
      lastClickedIndex: state.lastClickedIndex,
      isSelectionViewActive: state.isSelectionViewActive,
    };
  };

  const saveSelectedContentIds = (ids: string[]): void => {
    // A failed delete also restores the selection after the search closes, so
    // this save does not stop with the page signal.
    void Effect.runPromise(
      searchWrite({
        deps: ctx.deps,
        context: "search:save-selection-failed",
        message: "Could not save your selection.",
        errorCategory: "yellow",
        write: Effect.tryPromise({
          try: () =>
            ctx.deps.bgModules.searchPersistence.setSelectedContentIds(ids),
          catch: (error) => error,
        }),
      }),
    );
  };

  const resetSelectionState = (options?: { persist?: boolean }) => {
    const inputs = ctx.getInputs();
    if (inputs.selectionController != null) {
      inputs.selectionController.clearSelection(options);
      return;
    }

    ctx.setState({
      selectedContentIds: [],
      lastClickedIndex: undefined,
      isSelectionViewActive: false,
    });

    if (options?.persist !== false) {
      saveSelectedContentIds([]);
    }
  };

  const setSelectionViewActive = (isSelectionViewActive: boolean) => {
    const inputs = ctx.getInputs();
    if (inputs.selectionController != null) {
      inputs.selectionController.setSelectionViewActive(isSelectionViewActive);
      return;
    }

    ctx.setState({ isSelectionViewActive });
  };

  const toggleSelectionView = async () => {
    const selectionState =
      ctx.getInputs().selectionController?.toggleSelectionView() ??
      (() => {
        const isNowActive = !ctx.getState().isSelectionViewActive;
        ctx.setState({
          isSelectionViewActive: isNowActive,
        });
        return {
          ...getSelectionState(),
          isSelectionViewActive: isNowActive,
        };
      })();

    if (
      selectionState.isSelectionViewActive &&
      selectionState.selectedContentIds.length > 0
    ) {
      const cachedEntities = ctx.deps.globalLogic.state.contentEntities;
      const missingIds = selectionState.selectedContentIds.filter(
        (id) => !cachedEntities[id],
      );

      if (missingIds.length > 0) {
        const signal = ctx.getSignal();
        const searchIdBefore = ctx.runtime.latestSearchId;
        ctx.setState({ loadState: "running" });
        try {
          const entities =
            await ctx.deps.bgModules.pageInteractions.getContentEntities({
              contentIds: missingIds,
            });
          if (signal.aborted) {
            return;
          }
          ctx.deps.globalLogic.addContentEntitiesToCache(entities);

          if (searchIdBefore === ctx.runtime.latestSearchId) {
            ctx.setState({
              loadState: "success",
              errorMessage: null,
            });
          }
        } catch (e) {
          if (searchIdBefore === ctx.runtime.latestSearchId) {
            ctx.setState({
              loadState: "error",
              errorMessage: normalizeErrorMessage(e, "Search failed"),
            });
          }
          throw e;
        }
      }
    }
  };

  const showSelectionView = async () => {
    if (getSelectionState().isSelectionViewActive) {
      return;
    }

    await toggleSelectionView();
  };

  const toggleSelection = (
    contentId: string,
    options?: { index?: number; mode?: "append" | "replace" | "remove" },
  ) => {
    const inputs = ctx.getInputs();
    if (inputs.selectionController != null) {
      inputs.selectionController.toggleSelection(contentId, options);
      return;
    }

    const currentSelectedIds = ctx.getState().selectedContentIds;
    let nextSelectedContentIds: string[];

    if (options?.mode === "replace") {
      nextSelectedContentIds = [contentId];
    } else if (options?.mode === "remove") {
      nextSelectedContentIds = currentSelectedIds.filter(
        (id) => id !== contentId,
      );
    } else if (options?.mode === "append") {
      nextSelectedContentIds = currentSelectedIds.includes(contentId)
        ? currentSelectedIds
        : [...currentSelectedIds, contentId];
    } else {
      const idIndex = currentSelectedIds.indexOf(contentId);
      if (idIndex === -1) {
        nextSelectedContentIds = [...currentSelectedIds, contentId];
      } else {
        nextSelectedContentIds = currentSelectedIds.filter(
          (id) => id !== contentId,
        );
      }
    }

    const hasNoSelectionAnymore = nextSelectedContentIds.length === 0;

    if (hasNoSelectionAnymore) {
      ctx.setState({
        isSelectionViewActive: false,
      });
    }

    ctx.setState({
      selectedContentIds: nextSelectedContentIds,
      lastClickedIndex: options?.index ?? ctx.getState().lastClickedIndex,
    });
    saveSelectedContentIds(nextSelectedContentIds);
  };

  const selectRange = (index: number) => {
    const inputs = ctx.getInputs();
    const navigableResults = ctx.getNavigableResults();
    if (inputs.selectionController != null) {
      inputs.selectionController.selectRange(
        index,
        navigableResults.map((result) => result.id),
      );
      return;
    }

    const lastIndex =
      ctx.getState().lastClickedIndex ??
      getLastSelectedResultIndex(ctx.getState().selectedContentIds);
    if (lastIndex === undefined) {
      const entity = navigableResults[index];
      if (entity) {
        toggleSelection(entity.id, { index });
      }
      return;
    }

    const start = Math.min(lastIndex, index);
    const end = Math.max(lastIndex, index);
    const idsToSelect = navigableResults.slice(start, end + 1).map((r) => r.id);

    const nextSelectedContentIds = [
      ...new Set([...ctx.getState().selectedContentIds, ...idsToSelect]),
    ];

    ctx.setState({
      selectedContentIds: nextSelectedContentIds,
      lastClickedIndex: index,
    });
    saveSelectedContentIds(nextSelectedContentIds);
  };

  const getLastSelectedResultIndex = (
    selectedContentIds: string[],
  ): number | undefined => {
    const lastSelectedContentId =
      selectedContentIds[selectedContentIds.length - 1];
    if (!lastSelectedContentId) {
      return undefined;
    }

    const index = ctx
      .getNavigableResults()
      .findIndex((result) => result.id === lastSelectedContentId);
    return index === -1 ? undefined : index;
  };

  const clearSelection = () => {
    resetSelectionState();
  };

  const confirmClearSelection = async (): Promise<void> => {
    const count = getSelectionState().selectedContentIds.length;
    if (
      !(await ctx.plugins.confirmation.request({
        title: "Clear selection",
        description: `Clear ${count} selected item${count === 1 ? "" : "s"}? This action can't be undone.`,
        confirmLabel: "Clear",
      }))
    ) {
      return;
    }
    clearSelection();
  };

  const findSelectedContentEntity = (id: string): ContentEntity | undefined => {
    const resultEntity = ctx
      .getState()
      .filteredResults.find((entity) => entity.id === id);
    if (resultEntity) {
      return resultEntity;
    }

    const cachedEntity = ctx.deps.globalLogic.state.contentEntities[id];
    if (cachedEntity) {
      return cachedEntity as ContentEntity;
    }

    return undefined;
  };

  const deleteSelectedEntities = async () => {
    const ids = [...getSelectionState().selectedContentIds];
    if (ids.length === 0) {
      return;
    }

    await ctx.deletion().deleteResults(ids, {
      title: "Delete items",
      description: `Do you really want to delete ${ids.length} items?`,
      confirmLabel: "Delete",
    });
  };

  const addTagsToSelectedEntities = async (tagId: string, tagName: string) => {
    const ids = [...getSelectionState().selectedContentIds];
    for (const id of ids) {
      await ctx.addTag(id, tagId, tagName);
    }
  };

  const setDragSelection = (selection?: {
    start: { x: number; y: number };
    current: { x: number; y: number };
    mode: "append" | "replace" | "remove";
    initialSelectedIds: string[];
  }) => {
    ctx.setState({ dragSelection: selection });
  };

  const setMultiSelectActionMenuOpen = (isOpen: boolean) => {
    ctx.setState({ isMultiSelectActionMenuOpen: isOpen });
  };

  const setMultiSelectTagPickerOpen = (isOpen: boolean) => {
    ctx.setState({ isMultiSelectTagPickerOpen: isOpen });
  };

  const updateDragSelection = (
    current: { x: number; y: number },
    selectedIdsUnderLasso: string[],
  ) => {
    const inputs = ctx.getInputs();
    const { dragSelection } = ctx.getState();
    if (!dragSelection) return;

    const { mode, initialSelectedIds, start } = dragSelection;
    let nextSelectedContentIds: string[];

    if (mode === "replace") {
      nextSelectedContentIds = selectedIdsUnderLasso;
    } else if (mode === "remove") {
      const selectedSet = new Set(initialSelectedIds);
      selectedIdsUnderLasso.forEach((id) => selectedSet.delete(id));
      nextSelectedContentIds = Array.from(selectedSet);
    } else {
      nextSelectedContentIds = [
        ...new Set([...initialSelectedIds, ...selectedIdsUnderLasso]),
      ];
    }

    if (inputs.selectionController != null) {
      inputs.selectionController.setSelectedContentIds(nextSelectedContentIds, {
        persist: false,
      });
      // The pointer position is not written to state here: nothing
      // reads `dragSelection.current`, and a write per pointer update
      // would re-render the whole search tree while dragging.
      return;
    }

    ctx.setState({
      dragSelection: {
        start,
        current,
        mode,
        initialSelectedIds,
      },
      selectedContentIds: nextSelectedContentIds,
    });
  };

  const cancelDragSelection = () => {
    const inputs = ctx.getInputs();
    const { dragSelection } = ctx.getState();
    if (!dragSelection) return;
    if (inputs.selectionController != null) {
      inputs.selectionController.setSelectedContentIds(
        dragSelection.initialSelectedIds,
        {
          persist: false,
        },
      );
      ctx.setState({
        dragSelection: undefined,
      });
      return;
    }

    ctx.setState({
      selectedContentIds: dragSelection.initialSelectedIds,
      dragSelection: undefined,
    });
  };

  const finishDragSelection = (
    selectedIds: string[],
    options?: { mode: "append" | "replace" | "remove" },
  ) => {
    const inputs = ctx.getInputs();
    if (!ctx.getState().dragSelection) {
      return;
    }

    // Now selection is already updated in real-time, just clear the drag state
    ctx.setState({
      dragSelection: undefined,
    });
    if (inputs.selectionController != null) {
      const selectionState = inputs.selectionController.getStateSnapshot();
      inputs.selectionController.setSelectedContentIds(
        selectionState.selectedContentIds,
      );
      return;
    }

    saveSelectedContentIds(ctx.getState().selectedContentIds);
  };

  const selectRangeBetween = (startIndex: number, endIndex: number) => {
    const inputs = ctx.getInputs();
    const navigableResults = ctx.getNavigableResults();
    const start = Math.min(startIndex, endIndex);
    const end = Math.max(startIndex, endIndex);
    const idsToSelect = navigableResults
      .slice(start, end + 1)
      .map((result) => result.id);

    if (idsToSelect.length === 0) {
      return;
    }

    if (inputs.selectionController != null) {
      inputs.selectionController.setSelectedContentIds(
        [
          ...inputs.selectionController.getStateSnapshot().selectedContentIds,
          ...idsToSelect,
        ],
        {
          lastClickedIndex: endIndex,
        },
      );
      return;
    }

    const nextSelectedContentIds = [
      ...new Set([...ctx.getState().selectedContentIds, ...idsToSelect]),
    ];

    ctx.setState({
      selectedContentIds: nextSelectedContentIds,
      lastClickedIndex: endIndex,
    });
    saveSelectedContentIds(nextSelectedContentIds);
  };

  return {
    getSelectionState,
    saveSelectedContentIds,
    resetSelectionState,
    setSelectionViewActive,
    toggleSelectionView,
    showSelectionView,
    toggleSelection,
    selectRange,
    clearSelection,
    confirmClearSelection,
    findSelectedContentEntity,
    deleteSelectedEntities,
    addTagsToSelectedEntities,
    setDragSelection,
    setMultiSelectActionMenuOpen,
    setMultiSelectTagPickerOpen,
    updateDragSelection,
    cancelDragSelection,
    finishDragSelection,
    selectRangeBetween,
  };
}

export type SearchResultSelection = ReturnType<
  typeof createSearchResultSelection
>;
