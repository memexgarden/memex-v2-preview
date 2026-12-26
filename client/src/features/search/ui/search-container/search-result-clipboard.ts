import { Effect, Semaphore } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runSearch } from "./run-search";
import { searchWrite } from "./search-write";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchResultSelection } from "./search-result-selection";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { getCurrentLocationSearch } from "@/features/search/ui/result-cards/utils/mobile-open";
import {
  isResultTemplateContentType,
  getResultTemplateSetting,
  type ResultTemplateSettings,
} from "@app/common/features/result-templates/types";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import { lazyResultCardTransfer } from "@/features/core/live/ui/lazy-ui-modules";

type ResultCardTransferModule = Awaited<
  ReturnType<typeof lazyResultCardTransfer.load>
>;

/** What the result copy reads from the SearchLogic. */
export interface SearchResultClipboardContext extends Pick<
  SearchLogicCore,
  "deps" | "getInputs" | "getSignal" | "getState"
> {
  readonly selection: () => Pick<
    SearchResultSelection,
    "findSelectedContentEntity" | "getSelectionState"
  >;
  readonly getEntityUrl: (entity: ContentEntity) => string | undefined;
}

/** Copies the URLs or the formatted cards of the selected results to the clipboard. */
export function createSearchResultClipboard(ctx: SearchResultClipboardContext) {
  /** A copy starts after the one before it, so the last copy stays. */
  const copyLock = Semaphore.makeUnsafe(1);

  /** The copy finishes, and its failure shows, also after a close. */
  const runCopy = (copy: Effect.Effect<void, unknown>): Promise<void> =>
    runSearch(
      searchWrite({
        deps: ctx.deps,
        context: "search:copy-selection-failed",
        message: "Could not copy the selected items.",
        write: copyLock.withPermit(copy),
      }).pipe(Effect.asVoid),
      ctx.getSignal(),
      undefined,
    );

  const getSelectedEntities = (): ContentEntity[] =>
    ctx
      .selection()
      .getSelectionState()
      .selectedContentIds.flatMap((id) => {
        const entity = ctx.selection().findSelectedContentEntity(id);
        return entity ? [entity] : [];
      });

  const copySelectedUrls = (): void => {
    const urls = getSelectedEntities().flatMap((entity) => {
      const url = ctx.getEntityUrl(entity);
      return url ? [url] : [];
    });
    if (urls.length === 0) {
      return;
    }
    void runCopy(
      Effect.tryPromise({
        try: () => ctx.deps.services.clipboard.copyText(urls.join("\n")),
        catch: (error) => error,
      }),
    );
  };

  const copySelectedResults = async (): Promise<void> => {
    const selectedEntities = getSelectedEntities();
    if (selectedEntities.length > 0) {
      await runCopy(copyResults(selectedEntities));
    }
  };

  /** Loads the fields that a template needs. Without them, the copy uses the known fields. */
  const loadFieldsForCopy = (params: {
    selectedEntities: ContentEntity[];
    entitiesForFormattedCopy: ContentEntity[];
    resultTemplateSettings: ResultTemplateSettings;
    hydrate: ResultCardTransferModule["hydrateResultCardEntitiesForCopy"];
    isSameAccount: () => boolean;
  }): Effect.Effect<ContentEntity[]> => {
    const { selectedEntities, isSameAccount } = params;
    const { bgModules, globalLogic } = ctx.deps;
    const { errorHandling } = bgModules;
    const signal = ctx.getSignal();
    return cacheRead((requestSignal) =>
      params.hydrate({
        entities: params.entitiesForFormattedCopy,
        resultTemplateSettings: params.resultTemplateSettings,
        loadEntities: ({ contentIds, fields }) =>
          bgModules.pageInteractions.getContentEntities(
            {
              contentIds,
              includeTranscript: fields.includes("transcript"),
            },
            { signal: requestSignal },
          ),
      }),
    ).pipe(
      Effect.map((hydratedEntities) => {
        const hydratedEntitiesById = new Map(
          hydratedEntities.map((entity) => [entity.id, entity]),
        );
        return selectedEntities.map(
          (entity) => hydratedEntitiesById.get(entity.id) ?? entity,
        );
      }),
      Effect.catch((error) =>
        Effect.sync(() => {
          if (signal.aborted) return selectedEntities;
          errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "search-copy-hydration-failed",
              errorClass: "yellow",
            },
          });
          if (isSameAccount()) {
            globalLogic.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: "Could not load all fields for the copy.",
            });
          }
          return selectedEntities;
        }),
      ),
    );
  };

  const copyResults = (
    selectedEntities: ContentEntity[],
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const { globalLogic } = ctx.deps;
      const userId = globalLogic.state.user?.id;
      const isSameAccount = () => globalLogic.state.user?.id === userId;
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
      } = yield* cacheRead(() => lazyResultCardTransfer.load());
      const copyEntities = yield* loadFieldsForCopy({
        selectedEntities,
        entitiesForFormattedCopy,
        resultTemplateSettings,
        hydrate: hydrateResultCardEntitiesForCopy,
        isSameAccount,
      });
      if (!isSameAccount()) return;

      const globalState = globalLogic.state;
      const contentEntitiesById = {
        ...globalState.contentEntities,
        ...Object.fromEntries(
          copyEntities.map((entity) => [entity.id, entity]),
        ),
      };
      const referencesByContentEntityId = {
        ...globalState.referencesByContentEntityId,
        ...ctx.getState().searchResultReferencesByContentEntityId,
      };
      const clipboardItems = yield* Effect.try({
        try: () =>
          copyEntities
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
                useObsidianFormatting
                  ? transferData.markdown
                  : transferData.plainText
              ).trim();
            })
            .filter((value) => value.length > 0),
        catch: (error) => error,
      });
      if (clipboardItems.length === 0) {
        return;
      }
      yield* Effect.tryPromise({
        try: () =>
          copyTextToClipboard(
            ctx.deps.services.clipboard,
            clipboardItems.join("\n\n"),
            { allowPermissionPrompt: true },
          ),
        catch: (error) => error,
      });
    });

  return { copySelectedUrls, copySelectedResults };
}
