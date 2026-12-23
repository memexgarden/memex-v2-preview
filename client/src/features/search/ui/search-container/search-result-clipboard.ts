import type { SearchLogicCore } from "./search-logic-core";
import type { SearchResultSelection } from "./search-result-selection";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { getCurrentLocationSearch } from "@/features/search/ui/result-cards/utils/mobile-open";
import {
  isResultTemplateContentType,
  getResultTemplateSetting,
} from "@app/common/features/result-templates/types";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import { lazyResultCardTransfer } from "@/features/core/live/ui/lazy-ui-modules";

/** What the result copy reads from the SearchLogic. */
export interface SearchResultClipboardContext extends Pick<
  SearchLogicCore,
  "deps" | "executeTask" | "getInputs" | "getState"
> {
  readonly selection: () => Pick<
    SearchResultSelection,
    "findSelectedContentEntity" | "getSelectionState"
  >;
  readonly getEntityUrl: (entity: ContentEntity) => string | undefined;
}

/** Copies the URLs or the formatted cards of the selected results to the clipboard. */
export function createSearchResultClipboard(ctx: SearchResultClipboardContext) {
  let pendingSelectedResultsCopy: Promise<void> = Promise.resolve();

  const copySelectedUrls = () => {
    const urls = ctx
      .selection()
      .getSelectionState()
      .selectedContentIds.flatMap((id) => {
        const entity = ctx.selection().findSelectedContentEntity(id);
        const url = entity ? ctx.getEntityUrl(entity) : undefined;
        return url ? [url] : [];
      });

    if (urls.length === 0) {
      return;
    }

    void ctx.deps.services.clipboard.copyText(urls.join("\n"));
  };

  const copySelectedResults = async () => {
    const selectedEntities = ctx
      .selection()
      .getSelectionState()
      .selectedContentIds.flatMap((id) => {
        const entity = ctx.selection().findSelectedContentEntity(id);
        return entity ? [entity] : [];
      });
    const copyPromise = pendingSelectedResultsCopy.then(async () => {
      const copy = copySelectedResultsToClipboard(selectedEntities);
      await ctx.executeTask("copySelectedResults", () => copy);
      await copy;
    });
    pendingSelectedResultsCopy = copyPromise.catch(() => undefined);
    await copyPromise;
  };

  const copySelectedResultsToClipboard = async (
    selectedEntities: ContentEntity[],
  ): Promise<void> => {
    if (selectedEntities.length === 0) {
      return;
    }

    const globalState = ctx.deps.globalLogic.state;
    const resultTemplateSettings =
      ctx.deps.globalLogic.plugins.settings.state.settings?.resultTemplates
        ?.config.templates ?? {};
    const useObsidianFormatting = ctx
      .getInputs()
      .uiCapabilities.obsidian.isObsidianHostedDashboard(
        getCurrentLocationSearch(),
      );
    const entitiesForFormattedCopy = useObsidianFormatting
      ? selectedEntities
      : selectedEntities.filter((entity) => {
          if (!isResultTemplateContentType(entity.type)) {
            return false;
          }
          const setting = getResultTemplateSetting(
            resultTemplateSettings,
            entity.type,
          );
          return (
            setting.mode === "custom" && setting.template.trim().length > 0
          );
        });

    const {
      hydrateResultCardEntitiesForCopy,
      buildObsidianResultCardTransferData,
    } = await lazyResultCardTransfer.load();
    let copyEntities = selectedEntities;
    try {
      const hydratedEntities = await hydrateResultCardEntitiesForCopy({
        entities: entitiesForFormattedCopy,
        resultTemplateSettings,
        loadEntities: ({ contentIds, fields }) =>
          ctx.deps.bgModules.pageInteractions.getContentEntities({
            contentIds,
            includeTranscript: fields.includes("transcript"),
          }),
      });
      const hydratedEntitiesById = new Map(
        hydratedEntities.map((entity) => [entity.id, entity]),
      );
      copyEntities = selectedEntities.map(
        (entity) => hydratedEntitiesById.get(entity.id) ?? entity,
      );
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the copy that the user started finishes also when the page has closed, so its missing fields are still reported.
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "search-copy-hydration-failed",
          errorClass: "yellow",
        },
      });
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user must learn that the copy is not complete, also when the page has closed.
      ctx.getInputs().events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message: "Could not load all fields for the copy.",
      });
    }

    const contentEntitiesById = {
      ...globalState.contentEntities,
      ...Object.fromEntries(copyEntities.map((entity) => [entity.id, entity])),
    };
    const referencesByContentEntityId = {
      ...globalState.referencesByContentEntityId,
      ...ctx.getState().searchResultReferencesByContentEntityId,
    };
    const clipboardItems = copyEntities
      .map((entity) => {
        const transferData = buildObsidianResultCardTransferData(
          {
            entity,
            userId: globalState.user?.id,
            tagEntitiesById:
              ctx.deps.globalLogic.plugins.tags.state.tagEntities,
            contentEntitiesById,
            referencesByContentEntityId,
            resultTemplateSettings,
          },
          ctx.deps.services.runtimeConfig,
        );

        return (
          useObsidianFormatting ? transferData.markdown : transferData.plainText
        ).trim();
      })
      .filter((value) => value.length > 0);
    if (clipboardItems.length === 0) {
      return;
    }
    try {
      await copyTextToClipboard(
        ctx.deps.services.clipboard,
        clipboardItems.join("\n\n"),
        {
          allowPermissionPrompt: true,
        },
      );
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the copy that the user started finishes also when the page has closed, so its failure is still logged.
      ctx.deps.services.logger.error("Failed to copy selected results", {
        error,
      });
      throw error;
    }
  };

  return { copySelectedUrls, copySelectedResults };
}
