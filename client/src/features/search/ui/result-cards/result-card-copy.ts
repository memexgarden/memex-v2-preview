import type { ResultCardCopyActionContext } from "./logic-state";
import { buildResultCardNotesClipboardText } from "./result-card-notes-copy";
import { getMissingQuotedContentReference } from "./result-card-references";
import type { CardMouseEvent as MouseEvent } from "./shell-event-types";
import { toastManager } from "@/features/core/ui/coss/toast";
import type { MemexResultCardTransferData } from "@/features/obsidian/types";
import { buildLoadedContentEntityCacheEntries } from "@/ui-scripts/content-entity-cache";
import { lazyResultCardTransfer } from "@/ui-scripts/lazy-ui-modules";
import type { ExtUIContextType } from "@/ui-scripts/types";
import { resolveEntityFromCache } from "@/utils/content-entity";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { getResultTemplateSetting } from "@app/common/features/result-templates";
import type { ResultCardCore } from "./result-card-core";

export type ResultCardCopyContext = Pick<
  ResultCardCore,
  "executeTask" | "getInputs" | "getSignal" | "getState" | "setState"
>;

/** Copies a result card, with its template and notes, to the clipboard. */
export function createResultCardCopy(ctx: ResultCardCopyContext) {
  let copyFeedbackTimeout: number | null = null;
  const pendingQuoteTweetLoads: Record<
    string,
    Promise<Record<string, ContentEntity>>
  > = {};

  const clearCopyFeedbackTimeout = () => {
    if (copyFeedbackTimeout != null) {
      window.clearTimeout(copyFeedbackTimeout);
      copyFeedbackTimeout = null;
    }
  };

  const loadNotesForCopy = async (params: {
    globalLogic: ExtUIContextType["globalLogic"] | undefined;
    contentId: string;
  }): Promise<void> => {
    await params.globalLogic?.loadNotesForContentId(params.contentId);
  };

  const loadContentEntitiesForCopy = async (params: {
    bgModules: ExtUIContextType["bgModules"];
    contentIds: string[];
    fields: readonly string[];
    addContentEntitiesToCache:
      ((entities: ContentEntity[]) => void) | undefined;
  }): Promise<ContentEntity[]> => {
    try {
      const loadedEntities =
        await params.bgModules.pageInteractions.getContentEntities({
          contentIds: params.contentIds,
          includeTranscript: params.fields.includes("transcript"),
        });
      params.addContentEntitiesToCache?.(loadedEntities);
      return loadedEntities;
    } catch (error) {
      params.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "result-card-copy-hydration-failed",
          errorClass: "yellow",
        },
      });
      toastManager.add({
        type: "error",
        title: "Could not load all fields for the copy",
      });
      return [];
    }
  };

  const mergeLoadedContentEntities = (
    loadedContentEntitiesById: Record<string, ContentEntity>,
  ): void => {
    ctx.setState({
      loadedContentEntitiesById: {
        ...ctx.getState().loadedContentEntitiesById,
        ...loadedContentEntitiesById,
      },
    });
  };

  const loadMissingQuotedContentForTransfer = async (params: {
    missingQuotedContent: {
      id: string;
      expectedType: "twitter" | "linkedin";
      label: string;
    };
    contentEntitiesById: Record<string, ContentEntity>;
    addContentEntitiesToCache:
      ((entities: ContentEntity[]) => void) | undefined;
    createLoad: () => Promise<Record<string, ContentEntity>>;
  }): Promise<Record<string, ContentEntity>> => {
    const {
      missingQuotedContent,
      contentEntitiesById,
      addContentEntitiesToCache,
    } = params;
    const existingLoad = pendingQuoteTweetLoads[missingQuotedContent.id];
    const quoteContentLoad = existingLoad ?? params.createLoad();
    pendingQuoteTweetLoads[missingQuotedContent.id] = quoteContentLoad;
    try {
      const loadedContentEntitiesById = await quoteContentLoad;
      const loadedQuotedEntity = resolveEntityFromCache(
        loadedContentEntitiesById,
        missingQuotedContent.id,
      );
      if (loadedQuotedEntity?.type !== missingQuotedContent.expectedType) {
        return contentEntitiesById;
      }
      const loadedContentEntities = Array.from(
        new Set(Object.values(loadedContentEntitiesById)),
      );
      // The cache belongs to the page, so it takes the loaded post also when
      // this card has closed.
      addContentEntitiesToCache?.(loadedContentEntities);
      mergeLoadedContentEntities(loadedContentEntitiesById);
      return {
        ...contentEntitiesById,
        ...loadedContentEntitiesById,
      };
    } catch (error) {
      console.error(
        `Failed to load ${missingQuotedContent.label} for Obsidian result card payload`,
        error,
      );
      return contentEntitiesById;
    } finally {
      if (
        pendingQuoteTweetLoads[missingQuotedContent.id] === quoteContentLoad
      ) {
        delete pendingQuoteTweetLoads[missingQuotedContent.id];
      }
    }
  };

  const triggerCopyFeedback = () => {
    ctx.setState({ hasCopyFeedback: true });
    clearCopyFeedbackTimeout();
    copyFeedbackTimeout = window.setTimeout(() => {
      ctx.setState({ hasCopyFeedback: false });
      copyFeedbackTimeout = null;
    }, 3000);
  };

  const handleCopy = async (
    event: MouseEvent | undefined,
    params: {
      useFormattedResult: boolean;
      resultCardTransferData?: MemexResultCardTransferData;
      onCopy?: () => Promise<boolean>;
    },
  ) => {
    event?.stopPropagation();
    await ctx.executeTask("copy", async () => {
      ctx.setState({ hasCopyFeedback: false });
      try {
        let didCopy: boolean | undefined;
        if (params.useFormattedResult) {
          const clipboardText = params.resultCardTransferData?.markdown.trim();
          if (!clipboardText) return;
          const { clipboardService } = ctx.getInputs();
          if (!clipboardService) {
            throw new Error("Clipboard service is not configured");
          }
          await clipboardService.copyText(clipboardText);
          didCopy = true;
        } else {
          didCopy = await params.onCopy?.();
        }

        if (didCopy && !ctx.getSignal().aborted) {
          triggerCopyFeedback();
          toastManager.add({
            title: "Copied to clipboard",
            type: "success",
          });
        }
      } catch (error) {
        reportCopyError(error);
        throw error;
      }
    });
  };

  const reportCopyError = (error: unknown): void => {
    ctx.getInputs().errorHandling?.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "result-card:copy",
        errorClass: "yellow",
      },
    });
    if (!ctx.getSignal().aborted) {
      toastManager.add({
        title: "Could not copy result",
        type: "error",
      });
    }
  };

  const loadMissingQuoteTweetContent = async (
    context: ResultCardCopyActionContext,
  ): Promise<Record<string, ContentEntity>> => {
    const { contentEntitiesById, bgModules } = context;
    const missingQuotedContent = getMissingQuotedContentReference({
      entity: ctx.getInputs().entity,
      contentEntitiesById,
    });
    if (
      missingQuotedContent == null ||
      bgModules?.search?.getNonPrivateContentEntitiesByIds == null
    ) {
      return contentEntitiesById;
    }
    const search = bgModules.search;
    return loadMissingQuotedContentForTransfer({
      missingQuotedContent,
      contentEntitiesById,
      addContentEntitiesToCache: context.addContentEntitiesToCache,
      createLoad: () =>
        search
          .getNonPrivateContentEntitiesByIds({
            ids: [missingQuotedContent.id],
          })
          .then((entities) =>
            Object.fromEntries(buildLoadedContentEntityCacheEntries(entities)),
          ),
    });
  };

  const handleCopyAction = async (
    event: MouseEvent | undefined,
    context: ResultCardCopyActionContext,
  ): Promise<void> => {
    event?.stopPropagation();
    const { entity } = ctx.getInputs();
    const { bgModules, getCopyText, onCopy } = context;
    const includeNotes =
      event?.shiftKey === true && entity.type !== "annotation";
    const currentResultTemplateSettings =
      context.globalLogic?.plugins.settings?.state.settings?.resultTemplates
        ?.config.templates ?? context.resultTemplateSettings;
    const currentResultTemplateSetting =
      context.resultTemplateContentType != null
        ? getResultTemplateSetting(
            currentResultTemplateSettings,
            context.resultTemplateContentType,
          )
        : null;
    const shouldUseCurrentResultTemplate =
      context.isObsidianHostedSurface ||
      (currentResultTemplateSetting?.mode === "custom" &&
        currentResultTemplateSetting.template.trim().length > 0);
    let transferData: MemexResultCardTransferData | undefined;
    try {
      if (shouldUseCurrentResultTemplate) {
        const transferModule = await lazyResultCardTransfer.load();
        if (ctx.getSignal().aborted) {
          return;
        }
        const [payloadContentEntitiesById, hydratedEntities] =
          await Promise.all([
            loadMissingQuoteTweetContent(context),
            transferModule.hydrateResultCardEntitiesForCopy({
              entities: [entity],
              resultTemplateSettings: currentResultTemplateSettings,
              loadEntities: async ({ contentIds, fields }) => {
                if (bgModules?.pageInteractions.getContentEntities == null) {
                  return [];
                }
                return loadContentEntitiesForCopy({
                  bgModules,
                  contentIds,
                  fields,
                  addContentEntitiesToCache: context.addContentEntitiesToCache,
                });
              },
            }),
          ]);
        if (ctx.getSignal().aborted) {
          return;
        }
        const hydratedEntity = hydratedEntities[0] ?? entity;
        transferData = transferModule.buildObsidianResultCardTransferData(
          {
            entity: hydratedEntity,
            userId: context.currentUserId,
            tagEntitiesById: context.tagEntitiesById,
            contentEntitiesById: {
              ...payloadContentEntitiesById,
              [hydratedEntity.id]: hydratedEntity,
            },
            referencesByContentEntityId: context.referencesByContentEntityId,
            resultTemplateSettings: currentResultTemplateSettings,
          },
          context.services?.runtimeConfig,
        );
      }
      if (includeNotes) {
        let baseClipboardText: string | null;
        if (shouldUseCurrentResultTemplate) {
          baseClipboardText = transferData?.markdown ?? null;
        } else if (getCopyText != null) {
          baseClipboardText = await getCopyText();
        } else {
          const transferModule = await lazyResultCardTransfer.load();
          if (ctx.getSignal().aborted) {
            return;
          }
          transferData = transferModule.buildObsidianResultCardTransferData(
            {
              entity,
              userId: context.currentUserId,
              tagEntitiesById: context.tagEntitiesById,
              contentEntitiesById: context.contentEntitiesById,
              referencesByContentEntityId: context.referencesByContentEntityId,
              resultTemplateSettings: currentResultTemplateSettings,
            },
            context.services?.runtimeConfig,
          );
          baseClipboardText = transferData.plainText;
        }
        if (!baseClipboardText?.trim()) {
          return;
        }
        const notesClipboardText = await buildResultCardNotesClipboardText({
          entity,
          context,
          currentResultTemplateSettings,
          signal: ctx.getSignal(),
          loadNotesForCopy: loadNotesForCopy,
        });
        if (ctx.getSignal().aborted) return;
        const clipboardText = notesClipboardText
          ? `${baseClipboardText.trim()}\n\n## Notes\n\n${notesClipboardText}`
          : baseClipboardText.trim();
        const baseTransferData =
          transferData ??
          (
            await lazyResultCardTransfer.load()
          ).buildObsidianResultCardTransferData(
            {
              entity,
              userId: context.currentUserId,
              tagEntitiesById: context.tagEntitiesById,
              contentEntitiesById: context.contentEntitiesById,
              referencesByContentEntityId: context.referencesByContentEntityId,
              resultTemplateSettings: currentResultTemplateSettings,
            },
            context.services?.runtimeConfig,
          );
        await handleCopy(undefined, {
          useFormattedResult: true,
          resultCardTransferData: {
            ...baseTransferData,
            markdown: clipboardText,
          },
          onCopy,
        });
        return;
      }
      await handleCopy(undefined, {
        useFormattedResult: shouldUseCurrentResultTemplate,
        resultCardTransferData: transferData,
        onCopy,
      });
    } catch (error) {
      reportCopyError(error);
    }
  };

  return {
    handleCopyAction,
    clearCopyFeedbackTimeout,
  };
}

export type ResultCardCopy = ReturnType<typeof createResultCardCopy>;
