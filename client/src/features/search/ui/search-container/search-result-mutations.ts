import type { SearchLogicCore } from "./search-logic-core";
import type { SearchResultSelection } from "./search-result-selection";
import type { SearchResultMerges } from "./search-result-merges";
import {
  type OpenSearchResultContext,
  openSearchResult,
  annotateSearchResultEffect,
  createExtensionPageOpener,
} from "./open-search-result";
import type { SearchExternalAgent } from "./search-external-agent";
import type { SearchFailedUrlInbox } from "./search-failed-url-inbox";
import type { SearchViewSettings } from "./search-view-settings";
import type { NamedEntityFeedbackType } from "@app/common/features/named-entities/types";
import { getAnnotationTitle } from "../utils/safe-content";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { getSearchResultContentEntityId } from "../../utils/search-result-entities";
import type { SearchResultEntity } from "../../types";
import type { SearchLogicDependencies } from "./search-logic-types";
import { Effect, Result } from "effect";
import { normalizeErrorMessage } from "../utils/normalize-error-message";
import type {
  NotesListSourceContext,
  NotesSidebarSection,
} from "@/features/notes-list/types";

/** What the result mutations read and change in the SearchLogic. */
export interface SearchResultMutationsContext extends Pick<
  SearchLogicCore,
  | "deps"
  | "executeTask"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "plugins"
  | "setState"
> {
  readonly selection: () => Pick<
    SearchResultSelection,
    | "findSelectedContentEntity"
    | "getSelectionState"
    | "selectRange"
    | "toggleSelection"
  >;
  readonly merges: () => Pick<
    SearchResultMerges,
    "dismissPendingSearchEntry" | "mergeUpdatedEntityIntoResults"
  >;
  readonly getOpenSearchResultContext: () => OpenSearchResultContext;
  readonly agent: () => Pick<SearchExternalAgent, "addSearchResultToAi">;
  readonly addTagFilterAndOpenSidebar: (tagId: string) => Promise<void>;
  readonly inbox: () => Pick<
    SearchFailedUrlInbox,
    "removeFailedUrlInboxEntry" | "retryFailedUrlInboxEntry"
  >;
  readonly view: () => Pick<SearchViewSettings, "showNotes">;
  readonly submitNamedEntityFeedback: (params: {
    contentEntityId: string;
    namedEntityId: string;
    feedbackType: NamedEntityFeedbackType;
    details?: string;
  }) => Promise<void>;
}

/** Deletes, tags, saves and annotates results, and gives the result cards their actions. */
export function createSearchResultMutations(ctx: SearchResultMutationsContext) {
  const deleteEntity = async (
    entityId: string,
    options?: {
      skipConfirmation?: boolean;
      skipOptimisticCacheUpdate?: boolean;
    },
  ) => {
    if (!options?.skipConfirmation) {
      const entity = ctx.selection().findSelectedContentEntity(entityId);
      const label =
        entity?.type === "annotation"
          ? getAnnotationTitle(entity).trim()
          : entity &&
            (("title" in entity && entity.title?.trim()) ||
              ("text" in entity && entity.text?.trim()) ||
              ("caption" in entity && entity.caption?.trim()) ||
              ("description" in entity && entity.description?.trim()) ||
              ("url" in entity && entity.url?.trim()));
      const confirmed = await ctx.plugins.confirmation.request({
        title: label ? `Delete: ${label}` : "Delete item",
        truncateTitle: true,
        description: "Do you really want to delete this item?",
        confirmLabel: "Delete",
      });
      if (!confirmed) {
        return;
      }
    }

    if (!options?.skipOptimisticCacheUpdate) {
      removeEntitiesFromLocalCache([entityId]);
    }

    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the delete that the user confirmed must finish also when the page has closed.
    await ctx.deps.bgModules.pageInteractions.deletePage({
      pageId: entityId,
    });
  };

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

  const updateFilteredResultTags = (params: {
    entityId: string;
    updateTagIds: (tagIds: string[]) => string[];
  }): void => {
    const nextFilteredResults = ctx.getState().filteredResults.map((result) => {
      if (result.id !== params.entityId) {
        return result;
      }

      return {
        ...result,
        tag_ids: params.updateTagIds(result.tag_ids ?? []),
      };
    });

    ctx.setState({ filteredResults: nextFilteredResults });
  };

  const addTag = async (entityId: string, tagId: string, tagName: string) => {
    await ctx.deps.globalLogic.plugins.tags.addTagForContentEntity({
      tagId,
      name: tagName,
      contentId: entityId,
    });

    updateFilteredResultTags({
      entityId,
      updateTagIds: (tagIds) =>
        tagIds.includes(tagId) ? tagIds : [tagId, ...tagIds],
    });
  };

  const addTags = async (entityId: string, tagIds: string[]) => {
    const uniqueTagIds = [...new Set(tagIds)];
    if (uniqueTagIds.length === 0) {
      return;
    }

    await Promise.all(
      uniqueTagIds.map((tagId) =>
        ctx.deps.globalLogic.plugins.tags.addTagForContentEntity({
          tagId,
          contentId: entityId,
        }),
      ),
    );

    updateFilteredResultTags({
      entityId,
      updateTagIds: (existingTagIds) => [
        ...uniqueTagIds.filter((tagId) => !existingTagIds.includes(tagId)),
        ...existingTagIds,
      ],
    });
  };

  const saveAnnotationToLibrary = async (
    entityId: string,
  ): Promise<ContentEntity | undefined> => {
    const signal = ctx.getSignal();
    const result = ctx.getState().filteredResults.find((candidate) => {
      const candidateContentId = getSearchResultContentEntityId(candidate);
      return candidate.id === entityId || candidateContentId === entityId;
    });
    const contentId = result
      ? getSearchResultContentEntityId(result)
      : entityId;
    const savedEntity =
      await ctx.deps.bgModules.pageInteractions.saveContentEntityToUserLibrary({
        contentId,
      });
    if (signal.aborted) {
      return savedEntity;
    }

    ctx.deps.globalLogic.addContentEntitiesToCache([savedEntity]);
    ctx.setState({
      filteredResults: ctx.merges().mergeUpdatedEntityIntoResults(savedEntity),
    });
    return savedEntity;
  };

  const saveUnsavedResult = async (
    entity: SearchResultEntity,
  ): Promise<ContentEntity | undefined> => {
    if (entity.unsaved !== true) {
      return undefined;
    }

    return ctx.deps.globalLogic.saveUnsavedContentEntity(entity);
  };

  const removeTag = async (entityId: string, tagId: string) => {
    try {
      await ctx.deps.globalLogic.plugins.tags.removeTagForContentEntity({
        tagId,
        contentId: entityId,
      });
    } catch {
      // The tag plugin restored the cache and reported the failure.
      return;
    }
    if (ctx.getSignal().aborted) return;

    updateFilteredResultTags({
      entityId,
      updateTagIds: (tagIds) => tagIds.filter((id) => id !== tagId),
    });
  };

  const setNotePrivate: SearchLogicDependencies["globalLogic"]["setNotePrivate"] =
    (...args) => ctx.deps.globalLogic.setNotePrivate(...args);

  const openResult = (entity: SearchResultEntity): void => {
    openSearchResult(entity, {
      ...ctx.getOpenSearchResultContext(),
      mobileBrowser: ctx.deps.services.mobileBrowser,
    });
  };

  const annotateResult = (entity: SearchResultEntity): Promise<void> =>
    ctx.executeTask("annotateResult", () => annotateResultEffect(entity));

  /** Rule W: the page opens, or its failure is reported, also after the search closes. */
  const annotateResultEffect = (
    entity: SearchResultEntity,
  ): Effect.Effect<void, unknown> => {
    const { runtimeConfig, webExtension, mobileBrowser } = ctx.deps.services;
    const annotate = annotateSearchResultEffect(entity, {
      ...ctx.getOpenSearchResultContext(),
      mobileBrowser,
      openPageWithSidebar: createExtensionPageOpener({
        isWebApp: runtimeConfig.isWebApp,
        webExtension,
        openPageWithSidebar: (args) =>
          ctx.deps.bgModules.pageInteractions.openPageWithSidebar(args),
      }),
    });
    return Effect.uninterruptible(
      Effect.gen(function* () {
        const annotated = yield* Effect.result(annotate);
        if (Result.isSuccess(annotated)) return;
        const error = annotated.failure;
        yield* Effect.promise(async () => {
          ctx.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "search:annotate-result-failed",
              errorClass: "yellow",
            },
          });
          ctx.deps.globalLogic.events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message: normalizeErrorMessage(
              error,
              "Could not open the page for annotating.",
            ),
          });
        });
        return yield* Effect.fail(error);
      }),
    );
  };

  const addContentEntitiesToCache = (entities: ContentEntity[]) => {
    ctx.deps.globalLogic.addContentEntitiesToCache(entities);
  };

  const openVideoMiniPlayer: SearchLogicDependencies["globalLogic"]["openVideoMiniPlayer"] =
    (...args) => ctx.deps.globalLogic.openVideoMiniPlayer(...args);

  const emitResultCardEvent: SearchLogicDependencies["events"]["emitDetached"] =
    (event) => {
      ctx.getInputs().events.emitDetached(event);
    };

  const removePendingSearchEntriesForResultIds = (
    resultIds: string[],
  ): void => {
    if (resultIds.length === 0) {
      return;
    }

    const pendingEntries = ctx.deps.globalLogic.state.pendingSearchEntries;
    resultIds.forEach((resultId) => {
      if (pendingEntries[resultId] != null) {
        ctx.deps.globalLogic.removePendingSearchEntry(resultId);
      }
    });
  };

  const resultCardActions = {
    addSearchResultToAi: ctx.agent().addSearchResultToAi,
    addTagFilterAndOpenSidebar: ctx.addTagFilterAndOpenSidebar,
    annotateResult: annotateResult,
    dismissPendingSearchEntry: ctx.merges().dismissPendingSearchEntry,
    openResult: openResult,
    removeFailedUrlInboxEntry: ctx.inbox().removeFailedUrlInboxEntry,
    removeTag: removeTag,
    retryFailedUrlInboxEntry: ctx.inbox().retryFailedUrlInboxEntry,
    saveAnnotationToLibrary: saveAnnotationToLibrary,
    saveUnsavedResult: saveUnsavedResult,
    selectRange: ctx.selection().selectRange,
    setNotePrivate: setNotePrivate,
    showNotes: ctx.view().showNotes,
    submitNamedEntityFeedback: ctx.submitNamedEntityFeedback,
    toggleSelection: ctx.selection().toggleSelection,
  };

  const resultCardActionsWithOpenNotes = {
    ...resultCardActions,
    showNotes: (
      contentEntityId: string,
      sourceContext?: NotesListSourceContext,
      initialSidebarSection?: NotesSidebarSection,
    ) => {
      const onOpenNotes = ctx.getInputs().onOpenNotes;
      if (onOpenNotes == null) {
        throw new Error("Search onOpenNotes input is not set");
      }
      onOpenNotes(contentEntityId, sourceContext, initialSidebarSection);
    },
  };

  return {
    deleteEntity,
    removeEntitiesFromLocalCache,
    addTag,
    addTags,
    saveAnnotationToLibrary,
    saveUnsavedResult,
    removeTag,
    setNotePrivate,
    openResult,
    annotateResult,
    resultCardActions,
    resultCardActionsWithOpenNotes,
    addContentEntitiesToCache,
    openVideoMiniPlayer,
    emitResultCardEvent,
    removePendingSearchEntriesForResultIds,
  };
}

export type SearchResultMutations = ReturnType<
  typeof createSearchResultMutations
>;
