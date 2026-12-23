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
import type { SearchResultDeletion } from "./search-result-deletion";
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
    "findSelectedContentEntity" | "selectRange" | "toggleSelection"
  >;
  readonly deletion: () => Pick<SearchResultDeletion, "deleteResults">;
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
  const deleteEntity = async (entityId: string): Promise<void> => {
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
    await ctx.deletion().deleteResults([entityId], {
      title: label ? `Delete: ${label}` : "Delete item",
      truncateTitle: true,
      description: "Do you really want to delete this item?",
      confirmLabel: "Delete",
    });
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
    const { globalLogic, bgModules } = ctx.deps;
    const userId = globalLogic.state.user?.id;
    const result = ctx.getState().filteredResults.find((candidate) => {
      const candidateContentId = getSearchResultContentEntityId(candidate);
      return candidate.id === entityId || candidateContentId === entityId;
    });
    const contentId = result
      ? getSearchResultContentEntityId(result)
      : entityId;
    // The save finishes also when the search closes, so its message goes to the
    // global events. The background module reports the error itself.
    return bgModules.pageInteractions
      .saveContentEntityToUserLibrary({ contentId })
      .then(
        (savedEntity) => {
          if (globalLogic.state.user?.id !== userId) return savedEntity;
          globalLogic.addContentEntitiesToCache([savedEntity]);
          ctx.setState({
            filteredResults: ctx
              .merges()
              .mergeUpdatedEntityIntoResults(savedEntity),
          });
          return savedEntity;
        },
        () => {
          globalLogic.events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message: "Could not save the note to your library.",
          });
          return undefined;
        },
      );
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
