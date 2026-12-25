import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchResultMutations } from "./search-result-mutations";
import type { SearchResultNavigation } from "./search-result-navigation";
import type {
  SearchQuerySubmissionResult,
  KeyboardEventLike,
} from "./search-logic-types";
import {
  type OpenSearchResultContext,
  getSearchResultEntityUrl,
  getSearchResultLinkUrl,
  shouldOpenResultInMobileBrowser,
  openUrlInMobileBrowser,
} from "./open-search-result";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SearchResultEntity } from "../../types";
import { getSearchResultContentEntityId } from "../../utils/search-result-entities";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { Effect } from "effect";
import { normalizeErrorMessage } from "../utils/normalize-error-message";

/** What the result keyboard and select handlers read and change in the SearchLogic. */
export interface SearchResultKeyboardContext extends Pick<
  SearchLogicCore,
  "deps" | "getInputs" | "getState" | "searchPerformance" | "setState"
> {
  readonly runtime: Pick<SearchLogicRuntime, "summaryRequest">;
  readonly mutations: () => Pick<SearchResultMutations, "openResult">;
  readonly nav: () => Pick<
    SearchResultNavigation,
    | "focusResultIndex"
    | "getSelectedNavigableResult"
    | "navigateDown"
    | "navigateLeft"
    | "navigateRight"
    | "navigateUp"
  >;
  readonly submitQuery: () => Promise<SearchQuerySubmissionResult>;
  readonly submitCurrentQuery: () => Promise<void>;
  readonly submitDraftQuery: () => Promise<void>;
}

/** Handles the keyboard, the result select and summary actions and the result link URLs. */
export function createSearchResultKeyboard(ctx: SearchResultKeyboardContext) {
  const getOpenSearchResultContext = (): OpenSearchResultContext => {
    return {
      displayContext: ctx.getInputs().displayContext,
      dashboardViewType: ctx.getInputs().dashboardViewType,
      isSharedPage: ctx.getInputs().sharedSearchScope != null,
      globalLogic: ctx.deps.globalLogic,
      runtimeConfig: ctx.deps.services.runtimeConfig,
    };
  };

  const getEntityUrl = (entity: ContentEntity): string | undefined =>
    getSearchResultEntityUrl(entity, getOpenSearchResultContext());

  const getResultLinkUrl = (entity: SearchResultEntity): string | null =>
    getSearchResultLinkUrl(entity, getOpenSearchResultContext());

  const clearSummarySelection = () => {
    ctx.runtime.summaryRequest.cancel();
    const state = ctx.getState();
    if (
      state.selectSummaryState === "pristine" &&
      state.selectSummaryError == null &&
      state.selectSummaryErrorEntityId == null
    ) {
      return;
    }
    ctx.setState({
      selectSummaryState: "pristine",
      selectSummaryError: null,
      selectSummaryErrorEntityId: null,
    });
  };

  const invokeSelect = (entity: SearchResultEntity) => {
    const inputs = ctx.getInputs();
    if (inputs.onSelect) {
      inputs.onSelect(entity);
      return;
    }

    ctx.mutations().openResult(entity);
  };

  const handleSelect = (entity: SearchResultEntity) => {
    clearSummarySelection();
    invokeSelect(entity);
  };

  const selectSummaryEffect = (
    entity: SearchResultEntity,
    contentEntityId: string,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      ctx.setState({
        selectSummaryState: "running",
        selectSummaryError: null,
        selectSummaryErrorEntityId: null,
      });
      if (signal.aborted) return yield* Effect.interrupt;

      const searchChunkContext = yield* Effect.tryPromise({
        try: () =>
          ctx.deps.bgModules.pageInteractions.getPreferredSummaryChunkContext(
            { contentEntityId },
            { signal },
          ),
        catch: (error) => error,
      });
      if (signal.aborted) return yield* Effect.interrupt;

      ctx.setState({
        selectSummaryState: "success",
        selectSummaryError: null,
        selectSummaryErrorEntityId: null,
      });
      if (signal.aborted) return yield* Effect.interrupt;
      invokeSelect(
        searchChunkContext != null ? { ...entity, searchChunkContext } : entity,
      );
    });

  const selectSummary = (
    entity: SearchResultEntity,
    onFailure: "inline" | "throw",
  ): Promise<void> => {
    const signal = ctx.runtime.summaryRequest.start();
    const contentEntityId = getSearchResultContentEntityId(entity);
    const reportFailure = (error: unknown) => {
      if (signal.aborted) return;
      const message = normalizeErrorMessage(error, "Search failed");
      ctx.setState({
        selectSummaryState: "error",
        selectSummaryError: message,
        selectSummaryErrorEntityId: contentEntityId,
        selectSummaryErrorCount: ctx.getState().selectSummaryErrorCount + 1,
      });
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "search:select-summary",
          errorClass: "yellow",
        },
      });
    };

    return runTask({
      name: "selectSummary",
      signal,
      deps: ctx.deps,
      task: () =>
        selectSummaryEffect(entity, contentEntityId, signal).pipe(
          Effect.tapError((error) => Effect.sync(() => reportFailure(error))),
        ),
    }).then((outcome) => {
      if (
        signal.aborted ||
        outcome.kind === "interrupted" ||
        outcome.kind === "success"
      ) {
        return;
      }
      const error =
        outcome.kind === "error" ? outcome.error : new Error(outcome.message);
      if (outcome.kind === "defect") reportFailure(error);
      if (onFailure === "throw") throw error;
    });
  };

  /** Selects a result in the reference mode of the user. */
  const selectResultEntity = (entity: SearchResultEntity): Promise<void> =>
    runBoundaryEffect(
      Effect.suspend(() =>
        ctx.getState().selectedReferenceMode === "summary"
          ? cacheRead(() => selectSummary(entity, "inline"))
          : Effect.sync(() => handleSelect(entity)),
      ),
    );

  const handleYoutubeSegmentSelect = (entityId: string, offset: number) => {
    const url = `https://www.youtube.com/watch?v=${entityId}&t=${Math.floor(
      offset,
    )}`;
    if (shouldOpenResultInMobileBrowser()) {
      openUrlInMobileBrowser(url, {
        ...getOpenSearchResultContext(),
        mobileBrowser: ctx.deps.services.mobileBrowser,
      });
      return;
    }

    window.open(url, "_blank");
  };

  const handleKeyboardEvent = (
    event: KeyboardEventLike,
  ): Promise<boolean> | boolean => {
    const { key } = event;
    if (ctx.getInputs().displayContext === "sidebar") {
      event.stopPropagation?.();
    }

    if (
      key === "Escape" ||
      key === "ArrowDown" ||
      key === "ArrowUp" ||
      (ctx.getState().viewMode === "grid" &&
        (key === "ArrowLeft" || key === "ArrowRight")) ||
      key === "Enter"
    ) {
      event.preventDefault?.();
      event.stopPropagation?.();
    }

    if (key === "Escape") {
      clearSummarySelection();
      ctx.getInputs().onEscape?.();
      return true;
    }

    if (key === "ArrowDown") {
      ctx.nav().navigateDown({ select: event.shiftKey === true });
      return true;
    }

    if (key === "ArrowUp") {
      ctx.nav().navigateUp({ select: event.shiftKey === true });
      return true;
    }

    if (ctx.getState().viewMode === "grid" && key === "ArrowLeft") {
      ctx.nav().navigateLeft({ select: event.shiftKey === true });
      return true;
    }

    if (ctx.getState().viewMode === "grid" && key === "ArrowRight") {
      ctx.nav().navigateRight({ select: event.shiftKey === true });
      return true;
    }

    if (key === "Enter") {
      const selectedEntity = ctx.nav().getSelectedNavigableResult();
      if (selectedEntity) {
        void selectResultEntity(selectedEntity);
        return true;
      }

      ctx.searchPerformance.noteSubmitKey(event.timeStamp);
      if (ctx.getState().query.trim() !== "") {
        return ctx.submitQuery().then(() => true);
      }

      return ctx.submitCurrentQuery().then(() => true);
    }

    return false;
  };

  const handleComposerInputKeyboardEvent = (
    event: KeyboardEventLike,
  ): Promise<boolean> | boolean => {
    if (event.key === "ArrowDown" && ctx.getState().selectedIndex == null) {
      event.preventDefault?.();
      event.stopPropagation?.();
      ctx.nav().focusResultIndex(0);
      return true;
    }

    if (
      event.key === "ArrowUp" ||
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight"
    ) {
      return false;
    }

    if (event.key === "Enter") {
      event.preventDefault?.();
      event.stopPropagation?.();
      ctx.searchPerformance.noteSubmitKey(event.timeStamp);
      void ctx.submitDraftQuery();
      return true;
    }

    return handleKeyboardEvent(event);
  };

  return {
    getOpenSearchResultContext,
    getEntityUrl,
    getResultLinkUrl,
    clearSummarySelection,
    handleSelect,
    handleSelectSummary: (entity: SearchResultEntity) =>
      selectSummary(entity, "throw"),
    selectResultEntity,
    handleYoutubeSegmentSelect,
    handleKeyboardEvent,
    handleComposerInputKeyboardEvent,
  };
}

export type SearchResultKeyboard = ReturnType<
  typeof createSearchResultKeyboard
>;
