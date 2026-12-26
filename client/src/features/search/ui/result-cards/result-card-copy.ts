import { Effect } from "effect";
import type { ResultCardCopyActionContext } from "./logic-state";
import { buildResultCardNotesClipboardText } from "./result-card-notes-copy";
import { getMissingQuotedContentReference } from "./result-card-references";
import type { CardMouseEvent as MouseEvent } from "./shell-event-types";
import { toastManager } from "@/features/core/ui/coss/toast";
import { buildLoadedContentEntityCacheEntries } from "@/features/core/utils/content-entity-cache";
import { lazyResultCardTransfer } from "@/features/core/live/ui/lazy-ui-modules";
import { cacheRead } from "@/features/core/utils/cache-read";
import { resolveEntityFromCache } from "@/features/core/utils/content-entity";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  getResultTemplateSetting,
  type ResultTemplateSettings,
} from "@app/common/features/result-templates/types";
import type { SearchResultEntity } from "../search-container/logic";
import type { ResultCardCore } from "./result-card-core";

type ResultCardTransferModule = Awaited<
  ReturnType<typeof lazyResultCardTransfer.load>
>;

export type ResultCardCopyContext = Pick<
  ResultCardCore,
  "executeTask" | "getInputs" | "getSignal" | "getState" | "setState"
>;

/** Copies a result card, with its template and notes, to the clipboard. */
export function createResultCardCopy(ctx: ResultCardCopyContext) {
  let copyFeedbackTimeout: number | null = null;

  const clearCopyFeedbackTimeout = () => {
    if (copyFeedbackTimeout != null) {
      window.clearTimeout(copyFeedbackTimeout);
      copyFeedbackTimeout = null;
    }
  };

  const captureError = (error: unknown, context: string): void => {
    ctx.getInputs().errorHandling?.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  };

  /** Loads the fields that a template needs. Without them, the copy uses the known fields. */
  const loadFieldsForCopy = (params: {
    context: ResultCardCopyActionContext;
    entity: SearchResultEntity;
    resultTemplateSettings: ResultTemplateSettings;
    hydrate: ResultCardTransferModule["hydrateResultCardEntitiesForCopy"];
  }): Effect.Effect<SearchResultEntity> => {
    const { context, entity } = params;
    const { bgModules } = context;
    return cacheRead((signal) =>
      params.hydrate({
        entities: [entity],
        resultTemplateSettings: params.resultTemplateSettings,
        loadEntities: async ({ contentIds, fields }) => {
          if (bgModules?.pageInteractions.getContentEntities == null) {
            return [];
          }
          const entities = await bgModules.pageInteractions.getContentEntities(
            {
              contentIds,
              includeTranscript: fields.includes("transcript"),
            },
            { signal },
          );
          if (!signal.aborted) context.addContentEntitiesToCache?.(entities);
          return entities;
        },
      }),
    ).pipe(
      Effect.map(([hydratedEntity]) => hydratedEntity ?? entity),
      Effect.catch((error) =>
        Effect.sync(() => {
          bgModules?.errorHandling.events.emitDetached({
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
          return entity;
        }),
      ),
    );
  };

  /** Loads the quoted post that the page does not have. Without it, the copy has no quote. */
  const loadMissingQuotedContent = (
    context: ResultCardCopyActionContext,
    entity: SearchResultEntity,
  ): Effect.Effect<Record<string, ContentEntity>> => {
    const { contentEntitiesById, bgModules } = context;
    const missingQuotedContent = getMissingQuotedContentReference({
      entity,
      contentEntitiesById,
    });
    const search = bgModules?.search;
    if (
      missingQuotedContent == null ||
      search?.getNonPrivateContentEntitiesByIds == null
    ) {
      return Effect.succeed(contentEntitiesById);
    }
    return cacheRead(() =>
      search.getNonPrivateContentEntitiesByIds({
        ids: [missingQuotedContent.id],
      }),
    ).pipe(
      Effect.map((entities) => {
        const loadedContentEntitiesById = Object.fromEntries(
          buildLoadedContentEntityCacheEntries(entities),
        );
        const loadedQuotedEntity = resolveEntityFromCache(
          loadedContentEntitiesById,
          missingQuotedContent.id,
        );
        if (loadedQuotedEntity?.type !== missingQuotedContent.expectedType) {
          return contentEntitiesById;
        }
        context.addContentEntitiesToCache?.(
          Array.from(new Set(Object.values(loadedContentEntitiesById))),
        );
        ctx.setState({
          loadedContentEntitiesById: {
            ...ctx.getState().loadedContentEntitiesById,
            ...loadedContentEntitiesById,
          },
        });
        return { ...contentEntitiesById, ...loadedContentEntitiesById };
      }),
      Effect.catch((error) =>
        Effect.sync(() => {
          captureError(error, "result-card:load-quoted-content");
          return contentEntitiesById;
        }),
      ),
    );
  };

  const triggerCopyFeedback = () => {
    ctx.setState({ hasCopyFeedback: true });
    clearCopyFeedbackTimeout();
    copyFeedbackTimeout = window.setTimeout(() => {
      ctx.setState({ hasCopyFeedback: false });
      copyFeedbackTimeout = null;
    }, 3000);
  };

  const reportCopyError = (error: unknown): void => {
    captureError(error, "result-card:copy");
    if (!ctx.getSignal().aborted) {
      toastManager.add({
        title: "Could not copy result",
        type: "error",
      });
    }
  };

  /** Makes the text of a copy with a template or notes. Null means that there is nothing to copy. */
  const prepareText = (params: {
    context: ResultCardCopyActionContext;
    includeNotes: boolean;
    resultTemplateSettings: ResultTemplateSettings;
    useResultTemplate: boolean;
  }): Effect.Effect<string | null, unknown> =>
    Effect.gen(function* () {
      const { context, resultTemplateSettings } = params;
      const { entity } = ctx.getInputs();
      let text: string | null;
      if (!params.useResultTemplate && context.getCopyText != null) {
        text = yield* cacheRead(context.getCopyText);
      } else {
        const transferModule = yield* cacheRead(() =>
          lazyResultCardTransfer.load(),
        );
        const [contentEntitiesById, copyEntity] = params.useResultTemplate
          ? yield* Effect.all(
              [
                loadMissingQuotedContent(context, entity),
                loadFieldsForCopy({
                  context,
                  entity,
                  resultTemplateSettings,
                  hydrate: transferModule.hydrateResultCardEntitiesForCopy,
                }),
              ],
              { concurrency: "unbounded" },
            )
          : [context.contentEntitiesById, entity];
        text = yield* Effect.try({
          try: () => {
            const transferData =
              transferModule.buildObsidianResultCardTransferData(
                {
                  entity: copyEntity,
                  userId: context.currentUserId,
                  tagEntitiesById: context.tagEntitiesById,
                  contentEntitiesById: params.useResultTemplate
                    ? { ...contentEntitiesById, [copyEntity.id]: copyEntity }
                    : contentEntitiesById,
                  referencesByContentEntityId:
                    context.referencesByContentEntityId,
                  resultTemplateSettings,
                },
                context.services?.runtimeConfig,
              );
            return params.useResultTemplate
              ? transferData.markdown
              : transferData.plainText;
          },
          catch: (error) => error,
        });
      }
      const clipboardText = text?.trim();
      if (!clipboardText) return null;
      if (!params.includeNotes) return clipboardText;
      const notesText = yield* buildResultCardNotesClipboardText({
        entity,
        context,
        resultTemplateSettings,
      });
      return notesText
        ? `${clipboardText}\n\n## Notes\n\n${notesText}`
        : clipboardText;
    });

  const writeText = (text: string): Effect.Effect<boolean, unknown> =>
    Effect.tryPromise({
      try: async () => {
        const { clipboardService } = ctx.getInputs();
        if (!clipboardService) {
          throw new Error("Clipboard service is not configured");
        }
        await clipboardService.copyText(text);
        return true;
      },
      catch: (error) => error,
    });

  const handleCopyAction = async (
    event: MouseEvent | undefined,
    context: ResultCardCopyActionContext,
  ): Promise<void> => {
    event?.stopPropagation();
    const includeNotes =
      event?.shiftKey === true && ctx.getInputs().entity.type !== "annotation";
    const resultTemplateSettings =
      context.globalLogic?.plugins.settings?.state.settings?.resultTemplates
        ?.config.templates ?? context.resultTemplateSettings;
    const resultTemplateSetting =
      context.resultTemplateContentType != null
        ? getResultTemplateSetting(
            resultTemplateSettings,
            context.resultTemplateContentType,
          )
        : null;
    const useResultTemplate =
      context.isObsidianHostedSurface ||
      (resultTemplateSetting?.mode === "custom" &&
        resultTemplateSetting.template.trim().length > 0);
    await ctx.executeTask("copy", () =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          ctx.setState({ hasCopyFeedback: false });
          let didCopy: boolean | undefined;
          if (useResultTemplate || includeNotes) {
            // A card that closes during the preparation copies nothing.
            const text = yield* restore(
              prepareText({
                context,
                includeNotes,
                resultTemplateSettings,
                useResultTemplate,
              }),
            );
            if (text != null) didCopy = yield* writeText(text);
          } else {
            didCopy = yield* Effect.tryPromise({
              try: async () => context.onCopy?.(),
              catch: (error) => error,
            });
          }
          if (didCopy && !ctx.getSignal().aborted) {
            triggerCopyFeedback();
            toastManager.add({
              title: "Copied to clipboard",
              type: "success",
            });
          }
        }).pipe(
          Effect.tapError((error) => Effect.sync(() => reportCopyError(error))),
        ),
      ),
    );
  };

  return {
    handleCopyAction,
    clearCopyFeedbackTimeout,
  };
}
