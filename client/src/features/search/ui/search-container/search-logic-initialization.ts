import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runSearch } from "./run-search";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchInputSync } from "./search-input-sync";
import type { SearchContainerWidth } from "./search-container-width";
import type { SearchDashboardViews } from "./search-dashboard-views";
import type { SearchInitialUiState } from "./search-initial-ui-state";
import type { SearchFailedUrlInbox } from "./search-failed-url-inbox";
import type { SearchSourceParams } from "./search-source-params";
import type { SearchContentLoading } from "./search-content-loading";
import type { SearchPostInitialLoads } from "./search-post-initial-loads";
import type { SearchResultKeyboard } from "./search-result-keyboard";
import type { SearchResultMerges } from "./search-result-merges";
import type { SearchFilterUpdates } from "./search-filter-updates";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import {
  getDashboardLoadBenchmark,
  timeDashboardLoadEffect,
} from "@/features/core/utils/dashboard-load-benchmark";
import { listenForDashboardSearchWarmUp } from "@/features/search/utils/dashboard-search-warm-up";
import { PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS } from "./search-logic-constants";
import type { SearchResultEntity } from "../../types";
import { applyDashboardUrlImportEvent } from "./pending-search-entry-results";

/** What the start of a SearchLogic run reads and changes. */
export interface SearchLogicInitializationContext extends Pick<
  SearchLogicCore,
  | "deps"
  | "executeTask"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "listen"
  | "registerCleanup"
  | "setState"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    | "activeSearchStreams"
    | "inputsReady"
    | "pendingEntityEvents"
    | "pendingScopeRefresh"
    | "summaryRequest"
    | "summaryRequestOwner"
    | "warmUpSearchInFlight"
  >;
  readonly inputs: () => Pick<
    SearchInputSync,
    "applyInitialInputs" | "triggerDashboardSearchWarmUp"
  >;
  readonly container: () => Pick<
    SearchContainerWidth,
    "syncContainerResizeObserver"
  >;
  readonly views: () => Pick<
    SearchDashboardViews,
    | "getPendingDashboardViewDeepLinkId"
    | "resolveInitialDashboardView"
    | "syncStateToCurrentSharedScope"
  >;
  readonly initialLoad: () => Pick<
    SearchInitialUiState,
    "applyEntityEvent" | "loadInitialUiState" | "refreshResultsChangedElsewhere"
  >;
  readonly inbox: () => Pick<
    SearchFailedUrlInbox,
    "loadFailedUrlInboxEntries" | "shouldLoadFailedUrlInboxEntries"
  >;
  readonly source: () => Pick<SearchSourceParams, "getTwitterBotDashboardTid">;
  readonly load: () => Pick<SearchContentLoading, "loadContent">;
  readonly postInitial: () => Pick<
    SearchPostInitialLoads,
    "markInitialSearchSettled" | "schedulePostInitialSearchLoads"
  >;
  readonly keyboard: () => Pick<SearchResultKeyboard, "handleKeyboardEvent">;
  readonly merges: () => Pick<
    SearchResultMerges,
    | "removePendingSearchEntryResult"
    | "updatePendingImageUploadResult"
    | "updatePendingPdfImportResult"
    | "upsertPendingImageUploadResult"
    | "upsertPendingMobileImageFetchResult"
    | "upsertPendingPdfImportResult"
  >;
  readonly filterUpdates: () => Pick<
    SearchFilterUpdates,
    "notifyFiltersOpenChange"
  >;
}

/** Starts a run of the SearchLogic: the listeners, the initial search and the loads that follow it. */
export function createSearchLogicInitialization(
  ctx: SearchLogicInitializationContext,
) {
  /**
   * The list shows a failed search. The failure ends here, so that the user
   * can try again and the views, domains and inbox still load.
   */
  const loadInitialContent = (signal: AbortSignal): Effect.Effect<void> =>
    Effect.gen(function* () {
      const viewId = ctx.views().getPendingDashboardViewDeepLinkId();
      if (viewId != null) {
        yield* cacheRead(() => ctx.views().resolveInitialDashboardView(viewId));
      }
      yield* cacheRead(() =>
        ctx.load().loadContent({ performance: "page-load" }),
      );
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          ctx.postInitial().markInitialSearchSettled();
          ctx.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "search-initial-load-failed",
              errorClass: "yellow",
            },
          });
        }),
      ),
    );

  const onInitialize = async (): Promise<void> => {
    const signal = ctx.getSignal();
    if (ctx.runtime.summaryRequestOwner !== signal) {
      ctx.runtime.summaryRequestOwner = signal;
      ctx.runtime.summaryRequest = new LatestRequest(signal);
      ctx.setState({
        selectSummaryState: "pristine",
        selectSummaryError: null,
        selectSummaryErrorEntityId: null,
      });
    }
    ctx.inputs().applyInitialInputs();
    // The element's ref is not set again when this Logic restarts.
    ctx.container().syncContainerResizeObserver();
    const benchmark = getDashboardLoadBenchmark();
    benchmark?.mark("search-logic:initialize:start");

    const composerConnection = ctx.executeTask("composerConnection", () =>
      cacheRead(() =>
        ctx.deps.bgModules.chatgptComposer.hasHostConnection(),
      ).pipe(
        Effect.map((hasComposerHostConnection) =>
          ctx.setState({ hasComposerHostConnection }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            ctx.deps.services.logger.error(
              "Failed to load composer host connection",
              { error },
            );
          }),
        ),
      ),
    );

    ctx.runtime.pendingScopeRefresh = false;
    ctx.views().syncStateToCurrentSharedScope();

    // Results can remain visible when UI preference initialization fails.
    // Register saves before that work so a failure cannot leave the list unsubscribed.
    ctx.listen(ctx.getInputs().events, (event) => {
      if (event.type === "contentEntitiesChanged") {
        ctx
          .initialLoad()
          .refreshResultsChangedElsewhere(new Set(event.entityIds));
        return;
      }
      if (event.type === "contentEntitiesResyncRequired") {
        ctx.initialLoad().refreshResultsChangedElsewhere(null);
        return;
      }
      // A replayed save leaves its failed save in a new state, which
      // the list read at page load does not show.
      if (event.type === "queuedSavesReplayed") {
        if (ctx.inbox().shouldLoadFailedUrlInboxEntries()) {
          void ctx.inbox().loadFailedUrlInboxEntries();
        }
        return;
      }
      if (event.type !== "entityCreated" && event.type !== "entityUpdated") {
        return;
      }

      ctx.runtime.pendingEntityEvents?.push(event);
      ctx.initialLoad().applyEntityEvent(event);
    });
    ctx.runtime.inputsReady = true;

    if (ctx.views().getPendingDashboardViewDeepLinkId() != null) {
      ctx.setState({ loadState: "running" });
    }
    // A browse can run entirely outside Qdrant. Start warming before
    // that stream records activity and throttles focus events.
    if (ctx.getInputs().displayContext === "dashboard") {
      ctx.registerCleanup(
        listenForDashboardSearchWarmUp(
          () =>
            ctx.runtime.warmUpSearchInFlight ||
            ctx.runtime.activeSearchStreams.size > 0 ||
            ctx.getInputs().sharedSearchScope != null ||
            ctx.source().getTwitterBotDashboardTid() != null,
          ctx.inputs().triggerDashboardSearchWarmUp,
        ),
      );
    }
    const [, didInitializeUiState] = await runSearch(
      Effect.all(
        [
          loadInitialContent(signal).pipe(
            timeDashboardLoadEffect("search-logic:load-content"),
          ),
          cacheRead(() => ctx.initialLoad().loadInitialUiState()).pipe(
            timeDashboardLoadEffect("search-logic:init-ui-state"),
          ),
        ],
        { concurrency: "unbounded" },
      ),
      signal,
      [undefined, false],
    );
    if (!didInitializeUiState) {
      return;
    }
    ctx.postInitial().schedulePostInitialSearchLoads({
      includeDashboardViews: true,
    });
    benchmark?.mark("search-logic:initialize:post-bootstrap");

    if (
      ctx.getInputs().displayContext === "overlay-select" &&
      ctx.getInputs().editorInstanceId
    ) {
      ctx.listen(ctx.getInputs().events, (event) => {
        if (
          event.type === "mentionKeyDown" &&
          event.editorInstanceId === ctx.getInputs().editorInstanceId
        ) {
          ctx.keyboard().handleKeyboardEvent({
            key: event.key,
          } as React.KeyboardEvent<HTMLInputElement>);
        }
      });
    }
    ctx.listen(ctx.getInputs().events, (event) => {
      const inputs = ctx.getInputs();
      if (
        event.type === "dashboardImageUploadStarted" &&
        inputs.displayContext != null &&
        PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(inputs.displayContext)
      ) {
        ctx.setState({
          filteredResults: ctx.merges().upsertPendingImageUploadResult({
            id: event.tempId,
            type: "image",
            description: event.fileName,
            created_at: event.createdAt,
            updated_at: event.createdAt,
            isFake: true,
            fakeType: "pending-image-upload",
            renderKey: event.tempId,
            pendingImageUpload: {
              tempId: event.tempId,
              contentEntityId: event.contentEntityId,
              previewUrl: event.previewUrl,
              fileName: event.fileName,
              progress: event.progress,
              status: "uploading",
            },
          } as SearchResultEntity),
        });
      }
      if (
        event.type === "dashboardMobileImageFetchStarted" &&
        inputs.displayContext === "dashboard"
      ) {
        const createdAt = event.createdAt;
        ctx.setState({
          filteredResults: ctx.merges().upsertPendingMobileImageFetchResult({
            id: event.tempId,
            type: "image",
            description: event.fileName || "Shared image",
            created_at: createdAt,
            updated_at: createdAt,
            isFake: true,
            fakeType: "pending-search-entry",
            renderKey: event.tempId,
            pendingSearchEntryLoadState: "running",
            pendingSearchEntryDisplay: "placeholder",
          } as SearchResultEntity),
        });
      }
      if (
        event.type === "dashboardMobileImageFetchFinished" &&
        inputs.displayContext === "dashboard"
      ) {
        ctx.merges().removePendingSearchEntryResult({
          id: event.tempId,
        });
      }
      if (
        event.type === "dashboardImageUploadProgress" &&
        inputs.displayContext != null &&
        PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(inputs.displayContext)
      ) {
        ctx.merges().updatePendingImageUploadResult(event.tempId, (result) => ({
          ...result,
          pendingImageUpload: result.pendingImageUpload
            ? {
                ...result.pendingImageUpload,
                progress: Math.max(
                  result.pendingImageUpload.progress,
                  event.progress,
                ),
              }
            : result.pendingImageUpload,
        }));
      }
      if (
        event.type === "dashboardImageUploadProcessing" &&
        inputs.displayContext != null &&
        PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(inputs.displayContext)
      ) {
        ctx.merges().updatePendingImageUploadResult(event.tempId, (result) => ({
          ...result,
          pendingImageUpload: result.pendingImageUpload
            ? {
                ...result.pendingImageUpload,
                progress: 1,
                status: "processing",
                errorMessage: undefined,
              }
            : result.pendingImageUpload,
        }));
      }
      if (
        event.type === "dashboardImageUploadCompleted" &&
        inputs.displayContext != null &&
        PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(inputs.displayContext)
      ) {
        ctx.merges().updatePendingImageUploadResult(event.tempId, (result) => ({
          ...result,
          isFake: false,
          fakeType: undefined,
          pendingImageUpload: result.pendingImageUpload
            ? {
                ...result.pendingImageUpload,
                progress: 1,
                status: "complete",
                errorMessage: undefined,
              }
            : result.pendingImageUpload,
        }));
      }
      if (
        event.type === "dashboardImageUploadCancelled" &&
        inputs.displayContext != null &&
        PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(inputs.displayContext)
      ) {
        ctx.setState({
          filteredResults: ctx
            .getState()
            .filteredResults.filter(
              (result) =>
                result.fakeType !== "pending-image-upload" ||
                result.pendingImageUpload?.tempId !== event.tempId,
            ),
        });
      }
      if (
        event.type === "dashboardImageUploadFailed" &&
        inputs.displayContext != null &&
        PENDING_IMAGE_UPLOAD_DISPLAY_CONTEXTS.has(inputs.displayContext)
      ) {
        ctx.merges().updatePendingImageUploadResult(event.tempId, (result) => ({
          ...result,
          pendingImageUpload: result.pendingImageUpload
            ? {
                ...result.pendingImageUpload,
                progress: 1,
                status: "failed",
                errorMessage: event.errorMessage,
              }
            : result.pendingImageUpload,
        }));
      }
      if (
        event.type === "dashboardPdfImportStarted" &&
        inputs.displayContext === "dashboard"
      ) {
        ctx.setState({
          filteredResults: ctx.merges().upsertPendingPdfImportResult({
            id: event.tempId,
            type: "pdf",
            title: "",
            url: "",
            created_at: event.createdAt,
            updated_at: event.createdAt,
            status: "running",
            isFake: true,
            fakeType: "pending-pdf-import",
            renderKey: event.tempId,
            pendingPdfImport: {
              tempId: event.tempId,
              fileName: event.fileName,
              status: "uploading",
            },
          } as SearchResultEntity),
        });
      }
      if (
        event.type === "dashboardPdfImportMetadataReady" &&
        inputs.displayContext === "dashboard"
      ) {
        ctx.merges().updatePendingPdfImportResult(event.tempId, (result) => ({
          ...result,
          ...(typeof event.metadata.title === "string"
            ? { title: event.metadata.title }
            : {}),
          updated_at: Date.now(),
        }));
      }
      if (
        event.type === "dashboardPdfImportCompleted" &&
        inputs.displayContext === "dashboard"
      ) {
        const pendingIndex = ctx
          .getState()
          .filteredResults.findIndex(
            (result) =>
              result.fakeType === "pending-pdf-import" &&
              result.pendingPdfImport?.tempId === event.tempId,
          );
        if (pendingIndex === -1) {
          return;
        }

        const pendingResult = ctx.getState().filteredResults[
          pendingIndex
        ] as SearchResultEntity;
        const mergedEntity: SearchResultEntity = {
          ...(event.entity as SearchResultEntity),
          ...(pendingResult.renderKey != null
            ? { renderKey: pendingResult.renderKey }
            : {}),
          isFake: false,
          fakeType: undefined,
          pendingPdfImport: {
            tempId: event.tempId,
            fileName: pendingResult.pendingPdfImport?.fileName ?? "",
            status: "complete",
          },
        };

        const dedupedResults = ctx
          .getState()
          .filteredResults.filter(
            (result, index) =>
              index === pendingIndex || result.id !== event.entity.id,
          );
        const nextPendingIndex = dedupedResults.findIndex(
          (result) =>
            result.fakeType === "pending-pdf-import" &&
            result.pendingPdfImport?.tempId === event.tempId,
        );
        if (nextPendingIndex === -1) {
          return;
        }

        const nextResults = [...dedupedResults];
        nextResults[nextPendingIndex] = mergedEntity;
        ctx.setState({
          filteredResults: nextResults,
        });
      }
      if (
        event.type === "dashboardPdfImportCancelled" &&
        inputs.displayContext === "dashboard"
      ) {
        ctx.setState({
          filteredResults: ctx
            .getState()
            .filteredResults.filter(
              (result) =>
                result.fakeType !== "pending-pdf-import" ||
                result.pendingPdfImport?.tempId !== event.tempId,
            ),
        });
      }
      if (
        event.type === "dashboardPdfImportFailed" &&
        inputs.displayContext === "dashboard"
      ) {
        ctx.merges().updatePendingPdfImportResult(event.tempId, (result) => ({
          ...result,
          title:
            ("title" in result && typeof result.title === "string"
              ? result.title
              : "") ||
            result.pendingPdfImport?.fileName ||
            "",
          status: "failed",
          pendingPdfImport: result.pendingPdfImport
            ? {
                ...result.pendingPdfImport,
                status: "failed",
                errorMessage: event.errorMessage,
              }
            : {
                tempId: event.tempId,
                fileName: "",
                status: "failed",
                errorMessage: event.errorMessage,
              },
        }));
      }
      if (inputs.displayContext === "dashboard") {
        const urlImportPatch = applyDashboardUrlImportEvent({
          event,
          filteredResults: ctx.getState().filteredResults,
          query: ctx.getState().query,
          scopedContentEntityIds: inputs.contentEntitySet?.ids,
        });
        if (urlImportPatch != null) {
          ctx.setState(urlImportPatch);
        }
      }
      if (event.type === "sidebarClose") {
        ctx.filterUpdates().notifyFiltersOpenChange(false);
        ctx.setState({
          isFiltersOpen: false,
        });
      }
    });
    benchmark?.mark("search-logic:initialize:done");
    await composerConnection;
  };

  return { onInitialize };
}
