import { Effect } from "effect";
import type { SearchResultEntity } from "../search-container/logic";
import type { ResultCardActions, ResultCardSettingsLogic } from "./logic-state";
import type {
  CardMouseEvent as MouseEvent,
  CardPointerEvent as PointerEvent,
} from "./shell-event-types";
import {
  openUrlInMobileAppWebView,
  openUrlInNewBrowserTab,
  openUrlViaNativeOptions,
} from "./utils/mobile-open";
import { toastManager } from "@/features/core/ui/coss/toast";
import {
  lazyMobileShareFlow,
  lazyResultCardTransfer,
} from "@/features/core/live/ui/lazy-ui-modules";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import { normalizeResultTemplateSettings } from "@app/common/features/result-templates/types";
import type { ResultTemplateSettings } from "@app/common/features/result-templates/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { ResultCardCore } from "./result-card-core";
import type { ResultCardOverlays } from "./result-card-overlays";

export interface ResultCardActionHandlersContext extends Pick<
  ResultCardCore,
  "executeTask" | "getInputs" | "getSignal" | "getState"
> {
  readonly overlays: Pick<ResultCardOverlays, "closeMobileActionSheet">;
}

function reportFailedReference({
  error,
  message,
  errorHandling,
  showComposerError,
}: {
  error: unknown;
  message: string;
} & Pick<
  ReturnType<ResultCardCore["getInputs"]>,
  "errorHandling" | "showComposerError"
>): void {
  errorHandling?.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: "result-card:add-to-chatgpt",
      errorClass: "yellow",
    },
  });
  showComposerError?.(message);
}

/** Runs the actions of a result card: notes, selection, chats, saves, share and opening elsewhere. */
export function createResultCardActionHandlers(
  ctx: ResultCardActionHandlersContext,
) {
  const addToChatGpt = async (params: {
    title: string;
    transferInput: {
      userId: string | undefined;
      tagEntitiesById: Record<string, TagEntity>;
      contentEntitiesById: Record<string, ContentEntity>;
      referencesByContentEntityId: ExtUIContextType["globalState"]["referencesByContentEntityId"];
      resultTemplateSettings: ResultTemplateSettings;
    };
  }): Promise<void> => {
    if (!ctx.getState().canAddToChatGpt) {
      return;
    }
    const signal = ctx.getSignal();
    const { errorHandling, showComposerError } = ctx.getInputs();
    await ctx.executeTask("addToChatGpt", () =>
      Effect.gen(function* () {
        const { buildObsidianResultCardTransferData } =
          yield* Effect.tryPromise({
            try: () => lazyResultCardTransfer.load(),
            catch: (error) => error,
          });
        if (signal.aborted) return;
        const { chatgptComposer, entity, runtimeConfig } = ctx.getInputs();
        yield* Effect.tryPromise({
          try: async () => {
            const transferData = buildObsidianResultCardTransferData(
              { entity, ...params.transferInput },
              runtimeConfig,
            );
            await chatgptComposer!.addReference({
              id: entity.id,
              title: params.title,
              metadata: transferData.templateMetadata,
            });
          },
          catch: (error) => error,
        });
      }).pipe(
        Effect.catch((error) => {
          const message =
            error instanceof Error
              ? error.message
              : "Could not add this item to ChatGPT.";
          reportFailedReference({
            error,
            message,
            errorHandling,
            showComposerError,
          });
          return Effect.fail(new Error(message));
        }),
        // Rule W: a reference that the composer got, and the report of its
        // failure, finish also when the card has closed.
        Effect.uninterruptible,
      ),
    );
  };

  const openNotes = (params: {
    entityId: string;
    showNotes?: ResultCardActions["showNotes"];
    initialSidebarSection?: Parameters<
      NonNullable<ResultCardActions["showNotes"]>
    >[2];
  }) => {
    ctx.overlays.closeMobileActionSheet();
    params.showNotes?.(
      params.entityId,
      undefined,
      params.initialSidebarSection,
    );
  };

  const toggleSelection = (params: {
    entityId: string;
    index?: number;
    toggleSelection?: ResultCardActions["toggleSelection"];
  }) => {
    ctx.overlays.closeMobileActionSheet();
    params.toggleSelection?.(params.entityId, {
      index: params.index,
    });
  };

  // A busy task skips its factory. Submit each write once and let its caller
  // observe the same rejection even when the card no longer tracks the task.
  const trackWrite = async (
    name: "addToAiChat" | "saveUnsavedResult",
    submitted: Promise<unknown> | undefined,
  ): Promise<void> => {
    await ctx.executeTask(name, () =>
      Effect.tryPromise({
        try: () => Promise.resolve(submitted),
        catch: (error) => error,
      }).pipe(Effect.asVoid, Effect.uninterruptible),
    );
    await submitted;
  };

  const addToAiChat = async (params: {
    entityId: string;
    addSearchResultToAi?: ResultCardActions["addSearchResultToAi"];
  }) => {
    ctx.overlays.closeMobileActionSheet();
    await trackWrite(
      "addToAiChat",
      params.addSearchResultToAi?.(params.entityId),
    );
  };

  const saveUnsavedResult = async (params: {
    entity: SearchResultEntity;
    saveUnsavedResult?: ResultCardActions["saveUnsavedResult"];
  }) => {
    ctx.overlays.closeMobileActionSheet();
    await trackWrite(
      "saveUnsavedResult",
      params.saveUnsavedResult?.(params.entity),
    );
  };

  const shareResult = (params: {
    shareUrl: string;
    shareTitle?: string;
    errorHandling?: ExtUIContextType["bgModules"]["errorHandling"];
  }) => {
    ctx.overlays.closeMobileActionSheet();
    const signal = ctx.getSignal();
    const { clipboardService } = ctx.getInputs();
    void ctx.executeTask("share", () =>
      Effect.gen(function* () {
        const { requestShareFlow } = yield* Effect.tryPromise({
          try: () => lazyMobileShareFlow.load(),
          catch: (error) => error,
        });
        if (signal.aborted) return;
        const result = yield* requestShareFlow({
          source: "mobile-search-result-menu",
          signal,
          title: params.shareTitle,
          url: params.shareUrl,
        });
        if (result.status === "error") {
          return yield* Effect.fail(
            new Error(result.error ?? "Failed to open share sheet"),
          );
        }
        if (result.status !== "unsupported") return;
        if (!clipboardService) {
          return yield* Effect.fail(
            new Error("Clipboard service is not configured"),
          );
        }
        yield* Effect.tryPromise({
          try: () => copyTextToClipboard(clipboardService, params.shareUrl),
          catch: (error) => error,
        });
        if (!signal.aborted) {
          toastManager.add({
            title: "Link copied to clipboard",
            type: "success",
          });
        }
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            params.errorHandling?.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "result-card-share-failed",
                errorClass: "yellow",
              },
            });
            if (!signal.aborted) {
              toastManager.add({
                title: "Could not share link",
                type: "error",
              });
            }
          }),
        ),
        Effect.uninterruptible,
      ),
    );
  };

  const saveResultTemplate = async (
    settingsLogic: ResultCardSettingsLogic | undefined,
    templates: ResultTemplateSettings,
  ): Promise<void> => {
    if (settingsLogic == null) {
      throw new Error("Result template settings are unavailable");
    }
    await settingsLogic.updateSettingConfig(
      SETTINGS_CONFIG.resultTemplates.id,
      {
        templates: normalizeResultTemplateSettings(templates),
      },
    );
  };

  const openYoutubeTranscript = (
    event: MouseEvent | PointerEvent | undefined,
    params: {
      videoId: string | null;
      shareUrl: string | null;
      emitEvent: ExtUIContextType["events"]["emitDetached"] | undefined;
      events: ExtUIContextType["events"] | undefined;
    },
  ): void => {
    event?.stopPropagation();
    ctx.overlays.closeMobileActionSheet();
    if (params.videoId == null) {
      return;
    }
    const { entity } = ctx.getInputs();
    const transcriptRouteEvent = {
      type: "dashboardRouteRequested",
      route: "transcript",
      transcriptContent: {
        type: "youtube-transcript",
        videoId: params.videoId,
        sourceUrl:
          params.shareUrl ??
          `https://www.youtube.com/watch?v=${encodeURIComponent(params.videoId)}`,
        title:
          "title" in entity && typeof entity.title === "string"
            ? entity.title
            : undefined,
      },
    } as const;
    if (params.emitEvent) {
      params.emitEvent(transcriptRouteEvent);
      return;
    }
    params.events?.emitDetached(transcriptRouteEvent);
  };

  const openExternallyFromMobileSheet = (
    event: MouseEvent,
    shareUrl: string | null,
  ): void => {
    event.stopPropagation();
    if (!shareUrl) {
      return;
    }
    ctx.overlays.closeMobileActionSheet();
    openUrlViaNativeOptions(shareUrl);
  };

  const openPrimaryFromMobileSheet = (
    event: MouseEvent,
    params: {
      primaryMobileMemexOpenUrl: string;
      /** Opened in a phone's web browser, which has no Memex tools on the page itself. */
      webOpenUrl: string;
      shareUrl: string | null;
      youtubeMobileOpenUrl: string | null;
      annotationMobileMemexSavedUrl: string | null | undefined;
      annotationMobileMemexSelectorId: string | undefined;
    },
  ): void => {
    event.stopPropagation();
    ctx.overlays.closeMobileActionSheet();
    if (
      openUrlInMobileAppWebView(params.primaryMobileMemexOpenUrl, {
        savedUrl:
          params.annotationMobileMemexSavedUrl ??
          params.youtubeMobileOpenUrl ??
          (params.primaryMobileMemexOpenUrl === params.shareUrl
            ? params.shareUrl
            : undefined),
        selectorId: params.annotationMobileMemexSelectorId,
      })
    ) {
      return;
    }
    openUrlInNewBrowserTab(params.webOpenUrl);
  };

  const runSelectAction = (event?: { shiftKey?: boolean }): void => {
    const { resultActions, index, selectionActionContentId, entity } =
      ctx.getInputs();
    if (event?.shiftKey === true && resultActions?.selectRange != null) {
      resultActions.selectRange(index ?? 0);
      return;
    }
    toggleSelection({
      entityId: selectionActionContentId ?? entity.id,
      index,
      toggleSelection: resultActions?.toggleSelection,
    });
  };

  const runSaveAction = (params: {
    shouldUseUnsavedActionMenu: boolean;
    canSaveForeignAnnotation: boolean;
    isForeignAnnotationSaved: boolean;
    canonicalResultContentId: string;
  }): void => {
    const { entity, resultActions } = ctx.getInputs();
    if (params.shouldUseUnsavedActionMenu) {
      saveUnsavedResult({
        entity,
        saveUnsavedResult: resultActions?.saveUnsavedResult,
      });
      return;
    }
    if (!params.canSaveForeignAnnotation || params.isForeignAnnotationSaved) {
      return;
    }
    void resultActions?.saveAnnotationToLibrary?.(
      params.canonicalResultContentId,
    );
  };

  return {
    addToChatGpt,
    openNotes,
    toggleSelection,
    addToAiChat,
    saveUnsavedResult,
    shareResult,
    saveResultTemplate,
    openYoutubeTranscript,
    openExternallyFromMobileSheet,
    openPrimaryFromMobileSheet,
    runSelectAction,
    runSaveAction,
  };
}

export type ResultCardActionHandlers = ReturnType<
  typeof createResultCardActionHandlers
>;
