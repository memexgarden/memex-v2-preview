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
      globalLogic: ctx.deps.globalLogic,
      runtimeConfig: ctx.deps.services.runtimeConfig,
    };
  };

  const getEntityUrl = (entity: ContentEntity): string | undefined =>
    getSearchResultEntityUrl(entity, getOpenSearchResultContext());

  const getResultLinkUrl = (entity: SearchResultEntity): string | null =>
    getSearchResultLinkUrl(entity, getOpenSearchResultContext());

  const handleSelect = (entity: SearchResultEntity) => {
    const inputs = ctx.getInputs();
    if (inputs.onSelect) {
      inputs.onSelect(entity);
      return;
    }

    ctx.mutations().openResult(entity);
  };

  const selectSummary = async (
    entity: SearchResultEntity,
    onFailure: "show" | "throw",
  ) => {
    const requestSignal = ctx.runtime.summaryRequest.start();
    if (requestSignal.aborted) {
      return;
    }

    const contentEntityId = getSearchResultContentEntityId(entity);
    ctx.setState({
      selectSummaryState: "running",
      selectSummaryError: null,
    });

    const outcome = await runTask({
      name: "selectSummary",
      signal: requestSignal,
      deps: ctx.deps,
      task: () =>
        Effect.tryPromise({
          try: async () => {
            const searchChunkContext =
              await ctx.deps.bgModules.pageInteractions.getPreferredSummaryChunkContext(
                { contentEntityId },
                { signal: requestSignal },
              );
            if (requestSignal.aborted) {
              return;
            }
            ctx.setState({ selectSummaryState: "success" });
            if (!requestSignal.aborted) {
              handleSelect(
                searchChunkContext != null
                  ? { ...entity, searchChunkContext }
                  : entity,
              );
            }
          },
          catch: (error) => error,
        }),
    });

    if (
      requestSignal.aborted ||
      outcome.kind === "interrupted" ||
      outcome.kind === "success"
    ) {
      return;
    }

    const error =
      outcome.kind === "error" ? outcome.error : new Error(outcome.message);
    const message = normalizeErrorMessage(error, "Search failed");
    ctx.setState({
      selectSummaryState: "error",
      selectSummaryError: message,
    });
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "search:select-summary",
        errorClass: "yellow",
      },
    });
    if (onFailure === "throw") {
      throw error;
    }
    ctx.getInputs().events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message,
    });
  };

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
        handleSelect(selectedEntity);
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
    handleSelect,
    handleSelectSummary: (entity: SearchResultEntity) =>
      selectSummary(entity, "throw"),
    selectSummaryFromCard: (entity: SearchResultEntity) =>
      selectSummary(entity, "show"),
    handleYoutubeSegmentSelect,
    handleKeyboardEvent,
    handleComposerInputKeyboardEvent,
  };
}

export type SearchResultKeyboard = ReturnType<
  typeof createSearchResultKeyboard
>;
