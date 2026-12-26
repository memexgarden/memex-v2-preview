import { Effect, Result } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ConfirmationRequest } from "@/features/core/ui/components/confirmation-dialog/confirmation-dialog-plugin";
import { runSearch } from "./run-search";
import { searchWrite } from "./search-write";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchResultSelection } from "./search-result-selection";

export interface SearchResultDeletionContext extends Pick<
  SearchLogicCore,
  "deps" | "getInputs" | "getSignal" | "getState" | "plugins" | "setState"
> {
  readonly runtime: Pick<SearchLogicRuntime, "latestSearchId">;
  readonly selection: () => Pick<SearchResultSelection, "getSelectionState">;
}

/** Deletes results at once in the list and the cache, and puts back those that the server did not delete. */
export function createSearchResultDeletion(ctx: SearchResultDeletionContext) {
  const removeResultsFromCurrentList = (entityIds: string[]) => {
    const inputs = ctx.getInputs();
    const entityIdSet = new Set(entityIds);
    const {
      filteredResults,
      gridNavigationItems,
      snippets,
      selectedIndex,
      visibleResultIds,
    } = ctx.getState();
    const newFilteredResults = filteredResults.filter(
      (result) => !entityIdSet.has(result.id),
    );

    const newSnippets = { ...snippets };
    for (const entityId of entityIdSet) {
      delete newSnippets[entityId];
    }

    const newSelectedIndex =
      (selectedIndex ?? 0) >= newFilteredResults.length
        ? Math.max(0, newFilteredResults.length - 1)
        : selectedIndex;

    ctx.setState({
      filteredResults: newFilteredResults,
      gridNavigationItems: gridNavigationItems.filter(
        (item) => !entityIdSet.has(item.resultId),
      ),
      snippets: newSnippets,
      selectedIndex: newSelectedIndex,
      visibleResultIds: visibleResultIds.filter((id) => !entityIdSet.has(id)),
    });

    if (inputs.selectionController != null) {
      const selectionState = ctx.selection().getSelectionState();
      inputs.selectionController.setSelectedContentIds(
        selectionState.selectedContentIds.filter((id) => !entityIdSet.has(id)),
      );
    } else if (
      ctx.getState().selectedContentIds.some((id) => entityIdSet.has(id))
    ) {
      const nextSelectedContentIds = ctx
        .getState()
        .selectedContentIds.filter((id) => !entityIdSet.has(id));
      ctx.setState({
        selectedContentIds: nextSelectedContentIds,
        isSelectionViewActive:
          nextSelectedContentIds.length > 0 &&
          ctx.getState().isSelectionViewActive,
      });
      void ctx.deps.bgModules.searchPersistence.setSelectedContentIds(
        nextSelectedContentIds,
      );
    }

    const currentEntityId = ctx.deps.globalLogic.state.currentContentEntity;
    if (currentEntityId != null && entityIdSet.has(currentEntityId)) {
      ctx.deps.globalLogic.setCurrentContentEntity(undefined);
    }
  };

  const removeEntitiesFromLocalCache = (entityIds: string[]) => {
    removeResultsFromCurrentList(entityIds);
    const entityIdSet = new Set(entityIds);
    const contentEntities = {
      ...ctx.deps.globalLogic.state.contentEntities,
    };
    let hasRemovedContentEntity = false;
    for (const entityId of entityIdSet) {
      if (contentEntities[entityId]) {
        delete contentEntities[entityId];
        hasRemovedContentEntity = true;
      }
    }
    if (hasRemovedContentEntity) {
      ctx.deps.globalLogic.replaceContentEntityCache(contentEntities);
    }

    for (const entityId of entityIdSet) {
      ctx.deps.globalLogic.removePendingSearchEntry(entityId);
    }
  };

  const setSelection = (
    selectedContentIds: string[],
    isSelectionViewActive: boolean,
  ): void => {
    const { selectionController } = ctx.getInputs();
    if (selectionController != null) {
      selectionController.setSelectedContentIds(selectedContentIds, {
        isSelectionViewActive,
      });
      return;
    }
    ctx.setState({ selectedContentIds, isSelectionViewActive });
    void ctx.deps.bgModules.searchPersistence.setSelectedContentIds(
      selectedContentIds,
    );
  };

  /** Records the shown items, so that a failed delete can put them back. */
  const prepareRestore = () => {
    const { globalLogic } = ctx.deps;
    const { filteredResults, snippets } = ctx.getState();
    const { contentEntities, currentContentEntity, user } = globalLogic.state;
    const selection = ctx.selection().getSelectionState();
    const searchId = ctx.runtime.latestSearchId;

    const restoreResults = (ids: ReadonlySet<string>): void => {
      const results = [...ctx.getState().filteredResults];
      filteredResults.forEach((result, index) => {
        if (!ids.has(result.id) || results.some(({ id }) => id === result.id)) {
          return;
        }
        // Results can arrive or leave during the delete, so the place comes
        // from the nearest earlier result that is still in the list.
        const shownIds = results.map(({ id }) => id);
        const previous = filteredResults
          .slice(0, index)
          .findLast(({ id }) => shownIds.includes(id));
        results.splice(
          previous ? shownIds.indexOf(previous.id) + 1 : 0,
          0,
          result,
        );
      });
      ctx.setState({
        filteredResults: results,
        snippets: {
          ...Object.fromEntries(
            Object.entries(snippets).filter(([id]) => ids.has(id)),
          ),
          ...ctx.getState().snippets,
        },
      });
    };

    return (failedIds: string[]): void => {
      if (globalLogic.state.user?.id !== user?.id) return;
      globalLogic.addContentEntitiesToCache(
        failedIds.flatMap((id) =>
          contentEntities[id] ? [contentEntities[id] as ContentEntity] : [],
        ),
      );
      if (
        currentContentEntity != null &&
        failedIds.includes(currentContentEntity) &&
        globalLogic.state.currentContentEntity == null
      ) {
        globalLogic.setCurrentContentEntity(currentContentEntity);
      }
      if (searchId === ctx.runtime.latestSearchId) {
        restoreResults(new Set(failedIds));
      }
      const failedSelection = failedIds.filter((id) =>
        selection.selectedContentIds.includes(id),
      );
      if (failedSelection.length > 0) {
        const current = ctx.selection().getSelectionState();
        setSelection(
          [...new Set([...current.selectedContentIds, ...failedSelection])],
          selection.isSelectionViewActive,
        );
      }
    };
  };

  /** Asks for a confirmation. A confirmed delete finishes after a close. */
  const deleteAfterConfirmation = (
    ids: string[],
    request: ConfirmationRequest,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const { globalLogic } = ctx.deps;
      const userId = globalLogic.state.user?.id;
      const isConfirmed = yield* Effect.tryPromise({
        try: () => ctx.plugins.confirmation.request(request),
        catch: (error) => error,
      });
      if (!isConfirmed || globalLogic.state.user?.id !== userId) return;
      const restore = prepareRestore();
      removeEntitiesFromLocalCache(ids);
      yield* searchWrite({
        deps: ctx.deps,
        context: "search:delete-results-failed",
        message:
          ids.length === 1
            ? "Could not delete the item."
            : "Could not delete all of the items.",
        write: Effect.gen(function* () {
          const deletions = yield* Effect.forEach(
            ids,
            (pageId) =>
              Effect.result(
                Effect.tryPromise({
                  try: () =>
                    ctx.deps.bgModules.pageInteractions.deletePage({
                      pageId,
                      expectedUserId: userId,
                    }),
                  catch: (error) => error,
                }),
              ),
            { concurrency: "unbounded" },
          );
          const failure = deletions.find(Result.isFailure);
          if (!failure) return;
          restore(ids.filter((_, index) => Result.isFailure(deletions[index])));
          yield* Effect.fail(failure.failure);
        }),
      });
    }).pipe(Effect.uninterruptible);

  const deleteResults = (
    ids: string[],
    request: ConfirmationRequest,
  ): Promise<void> =>
    runSearch(
      deleteAfterConfirmation(ids, request),
      ctx.getSignal(),
      undefined,
    );

  return { deleteResults };
}

export type SearchResultDeletion = ReturnType<
  typeof createSearchResultDeletion
>;
