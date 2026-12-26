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
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import type { NamedEntityFeedbackType } from "@app/common/features/named-entities/types";
import { getAnnotationTitle } from "../utils/safe-content";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { getSearchResultContentEntityId } from "../../utils/search-result-entities";
import type { SearchResultEntity } from "../../types";
import type { SearchLogicDependencies } from "./search-logic-types";
import { Effect, Result } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runSearch } from "./run-search";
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

  /** The tags plugin saves each tag, and it shows and reports a failure. */
  const saveTags = (
    entityId: string,
    tags: Array<{ tagId: string; name?: string }>,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const { globalLogic } = ctx.deps;
      const signal = ctx.getSignal();
      const userId = globalLogic.state.user?.id;
      const tagIds = tags.map(({ tagId }) => tagId);
      yield* Effect.forEach(
        tags,
        (tag) =>
          Effect.tryPromise({
            try: () =>
              globalLogic.plugins.tags.addTagForContentEntity({
                ...tag,
                contentId: entityId,
              }),
            catch: (error) => error,
          }),
        { concurrency: "unbounded", discard: true },
      );
      if (signal.aborted || globalLogic.state.user?.id !== userId) return;
      updateFilteredResultTags({
        entityId,
        updateTagIds: (existingTagIds) => [
          ...tagIds.filter((tagId) => !existingTagIds.includes(tagId)),
          ...existingTagIds,
        ],
      });
    }).pipe(Effect.uninterruptible);

  const addTag = (
    entityId: string,
    tagId: string,
    name: string,
  ): Promise<void> =>
    runSearch(
      saveTags(entityId, [{ tagId, name }]),
      ctx.getSignal(),
      undefined,
    );

  const addTags = (entityId: string, tagIds: string[]): Promise<void> =>
    runSearch(
      saveTags(
        entityId,
        [...new Set(tagIds)].map((tagId) => ({ tagId })),
      ),
      ctx.getSignal(),
      undefined,
    );

  const showSaveFailure = <A>(
    save: Effect.Effect<A, unknown>,
    onShown?: (error: unknown) => void,
  ): Effect.Effect<A | undefined> => {
    const { globalLogic } = ctx.deps;
    const userId = globalLogic.state.user?.id;
    return save.pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (
            globalLogic.state.user?.id === userId &&
            !(error instanceof SaveInsufficientCreditsError)
          ) {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: report a submitted save failure to the same account after the search closes.
            globalLogic.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: `Could not save content: ${normalizeErrorMessage(error, "Unknown error")}`,
            });
            onShown?.(error);
          }
          return undefined;
        }),
      ),
      Effect.uninterruptible,
    );
  };

  /** The background reports a failure of this save. */
  const saveToLibrary = (
    contentId: string,
  ): Effect.Effect<ContentEntity | undefined> => {
    const { globalLogic, bgModules } = ctx.deps;
    const userId = globalLogic.state.user?.id;
    return showSaveFailure(
      Effect.gen(function* () {
        const savedEntity = yield* Effect.tryPromise({
          try: () =>
            bgModules.pageInteractions.saveContentEntityToUserLibrary({
              contentId,
              expectedUserId: userId,
            }),
          catch: (error) => error,
        }).pipe(Effect.map((entity) => ({ ...entity, unsaved: false })));
        if (globalLogic.state.user?.id === userId) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: update the global entity cache after the submitted library save succeeds for the same account.
          globalLogic.addContentEntitiesToCache([savedEntity]);
          ctx.setState({
            filteredResults: ctx
              .merges()
              .mergeUpdatedEntityIntoResults(savedEntity),
          });
        }
        return savedEntity;
      }),
    );
  };

  const saveAnnotationToLibrary = (
    entityId: string,
  ): Promise<ContentEntity | undefined> => {
    const result = ctx.getState().filteredResults.find((candidate) => {
      const candidateContentId = getSearchResultContentEntityId(candidate);
      return candidate.id === entityId || candidateContentId === entityId;
    });
    return runSearch(
      saveToLibrary(result ? getSearchResultContentEntityId(result) : entityId),
      ctx.getSignal(),
      undefined,
    );
  };

  const saveUnsavedResult = (
    entity: SearchResultEntity,
  ): Promise<ContentEntity | undefined> => {
    const { globalLogic, bgModules } = ctx.deps;
    return runSearch(
      entity.unsaved === true
        ? showSaveFailure(
            cacheRead(() => globalLogic.saveUnsavedContentEntity(entity)),
            (error) =>
              bgModules.errorHandling.events.emitDetached({
                type: "captureError",
                error,
                options: {
                  context: "search:save-unsaved-result",
                  errorClass: "red",
                },
              }),
          )
        : Effect.succeed(undefined),
      ctx.getSignal(),
      undefined,
    );
  };

  const removeTag = (entityId: string, tagId: string): Promise<void> => {
    const signal = ctx.getSignal();
    const { globalLogic } = ctx.deps;
    const userId = globalLogic.state.user?.id;
    return runSearch(
      Effect.tryPromise({
        try: () =>
          globalLogic.plugins.tags.removeTagForContentEntity({
            tagId,
            contentId: entityId,
          }),
        catch: (error) => error,
      }).pipe(
        Effect.map(() => {
          if (signal.aborted || globalLogic.state.user?.id !== userId) return;
          updateFilteredResultTags({
            entityId,
            updateTagIds: (tagIds) => tagIds.filter((id) => id !== tagId),
          });
        }),
        // The tag plugin restored the cache and reported the failure.
        Effect.ignore,
        Effect.uninterruptible,
      ),
      signal,
      undefined,
    );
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
    saveTags,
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
