import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { type CachedContentEntity } from "./base-global-ui-logic";
import { getUnsavedContentEntitySaveData } from "../utils/content-entity-save";
import { type TaskState } from "@app/common/features/core/logic/logic";
import {
  ContentEntity,
  PageEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import type {
  SaveContentReceiptOutput,
  SaveContentResponseMode,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/handlers/types";
import { emitErrorToContentScript } from "@/features/core/live/content-script/events";
import { normalizeCurrentPageTitle } from "@/features/core/utils/current-page-title";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import {
  getContentIdForUrl,
  getContentEntityUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import { resolveOnboardingSubstepIdForAction } from "@/features/onboarding/utils/types";
import { savePdfUrlToLibrary } from "@/features/global-ui-state/utils/save-pdf-url";
import { generateDeterministicCurrentPageIds } from "./current-page-id";
import {
  classifyCurrentWebPage,
  formatSavePageErrorMessage,
  getPendingSearchEntryUrl,
  SAVE_ENTITLEMENTS_REFRESH_DELAY_MS,
  resolveCurrentPageUrl,
} from "./content-script-save-helpers";
import type { ContentScriptPartDeps } from "./content-script-parts";

type ContentScriptPageSaveControllerDeps = Pick<
  ContentScriptPartDeps,
  | "bgModules"
  | "checkExtensionValidity"
  | "events"
  | "getSignal"
  | "getState"
  | "hasInFlightSourceContentSave"
  | "isActionAllowed"
  | "refreshEntitlementsOnce"
  | "removePendingSearchEntry"
  | "resolveCurrentContentEntity"
  | "runContentEntitySaveProcess"
  | "services"
  | "setPendingSearchEntry"
  | "setState"
  | "withTabBlocking"
>;

/**
 * Saves the current page of the content script: it builds the save request
 * from the page, runs the save and refreshes the entitlements after it.
 */
export class ContentScriptPageSaveController {
  constructor(private readonly deps: ContentScriptPageSaveControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private readonly entitlementsRefresh = new LatestRequest(() => this.signal);

  applySavedCurrentPageEntity(
    currentContentEntity: CachedContentEntity,
    savedEntity: ContentEntity,
    initialPersonalNoteCount?: number,
  ): void {
    const nextContentEntities = {
      ...this.state.contentEntities,
    };
    const currentTitle =
      typeof (currentContentEntity as { title?: string | null }).title ===
      "string"
        ? normalizeCurrentPageTitle(
            (currentContentEntity as { title?: string | null }).title,
          )
        : undefined;
    const savedTitle =
      typeof (savedEntity as { title?: string | null }).title === "string"
        ? normalizeCurrentPageTitle(
            (savedEntity as { title?: string | null }).title,
          )
        : undefined;

    if (currentContentEntity.id !== savedEntity.id) {
      delete nextContentEntities[currentContentEntity.id];
    }

    nextContentEntities[savedEntity.id] = {
      ...savedEntity,
      ...(savedTitle?.length ? { title: savedTitle } : {}),
      ...(savedTitle?.length
        ? {}
        : currentTitle?.length
          ? { title: currentTitle }
          : {}),
      unsaved: false,
    };

    this.deps.setState({
      contentEntities: nextContentEntities,
      currentContentEntity: savedEntity.id,
      initialPersonalNoteCount,
    });
  }

  private resolveCurrentPageUrl(
    currentContentEntity: CachedContentEntity,
  ): string {
    return resolveCurrentPageUrl({
      entityUrl:
        currentContentEntity.url ??
        getContentEntityUrl(
          currentContentEntity,
          this.deps.services.runtimeConfig,
        ) ??
        "",
      sourceUrlOverride:
        this.deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride(),
      windowUrl: window.location.href,
    });
  }

  private setPendingSearchEntryForEntity(
    entity: ContentEntity,
    loadState: TaskState,
    errorMessage?: string,
  ): void {
    this.deps.setPendingSearchEntry(entity.id, {
      url: getPendingSearchEntryUrl(entity, this.deps.services),
      loadState,
      ...(errorMessage != null ? { errorMessage } : {}),
    });
  }
  async buildCurrentPageSaveRequest(params: {
    currentContentEntity: CachedContentEntity;
  }): Promise<{
    data: Partial<ContentEntity> & { url: string };
    skipFetchHydration?: boolean;
  }> {
    const currentUrl =
      this.resolveCurrentPageUrl(params.currentContentEntity) ||
      window.location.href;
    const externalId =
      (params.currentContentEntity.url != null &&
      params.currentContentEntity.url !== currentUrl
        ? undefined
        : params.currentContentEntity.external_id) ??
      getContentIdForUrl(currentUrl);

    if (
      params.currentContentEntity.type === "youtube" ||
      params.currentContentEntity.type === "youtubeShorts"
    ) {
      const pageMetadata =
        await this.deps.services.contentExtraction.getPageMetadata();
      const currentYoutubeEntity =
        params.currentContentEntity as YoutubeContentEntity;

      return {
        data: {
          ...currentYoutubeEntity,
          title: pageMetadata.title || currentYoutubeEntity.title,
          description:
            pageMetadata.description ?? currentYoutubeEntity.description,
          published_at:
            pageMetadata.published_at ?? currentYoutubeEntity.published_at,
          external_id: externalId,
          url: currentUrl,
        },
      };
    }

    if (
      params.currentContentEntity.type !== "web" &&
      params.currentContentEntity.type !== "substack" &&
      params.currentContentEntity.type !== "claude"
    ) {
      return {
        data: {
          ...params.currentContentEntity,
          external_id: externalId,
          url: currentUrl,
        },
      };
    }

    const pageMetadata =
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: this read builds the user's page save, so it must finish after cleanup.
      await this.deps.services.contentExtraction.getPageEntityData();
    const { cleanedHtml } =
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: this read builds the user's page save, so it must finish after cleanup.
      this.deps.services.contentExtraction.getCurrentPageContent();
    const html = cleanedHtml.trim();
    const { full_text: _ignoredFullText, ...currentWebEntity } =
      params.currentContentEntity;
    const pageLikeContentType =
      pageMetadata.type === "substack" ? "substack" : currentWebEntity.type;
    const publicWebDetection =
      pageLikeContentType === "web" &&
      (currentWebEntity as Partial<PageEntity>).public_web_scope == null
        ? classifyCurrentWebPage({
            pageUrl: currentUrl,
            html,
          })
        : null;

    const mergedWebEntity =
      currentWebEntity.unsaved === true
        ? {
            ...currentWebEntity,
            ...pageMetadata,
            id: currentWebEntity.id,
            ...(currentWebEntity.user_id !== undefined
              ? { user_id: currentWebEntity.user_id }
              : {}),
            ...(currentWebEntity.tag_ids !== undefined
              ? { tag_ids: currentWebEntity.tag_ids }
              : {}),
            title:
              normalizeCurrentPageTitle(pageMetadata.title) ||
              currentWebEntity.title,
          }
        : {
            ...pageMetadata,
            ...currentWebEntity,
          };

    return {
      data: {
        ...mergedWebEntity,
        external_id: externalId,
        url: currentUrl,
        type: pageLikeContentType,
        ...(publicWebDetection
          ? {
              public_web_scope: publicWebDetection.scope,
              public_web_detection_evidence: publicWebDetection.evidence,
            }
          : {}),
        ...(html.length > 0 && { html }),
      },
      ...(html.length > 0 && {
        skipFetchHydration: true,
      }),
    };
  }

  async runCurrentPageSave(params: {
    awaitResult: boolean;
    blockTab: boolean;
    responseMode: SaveContentResponseMode;
  }): Promise<ContentEntity | undefined> {
    const currentContentEntity = this.deps.resolveCurrentContentEntity();
    if (!currentContentEntity) {
      throw new Error("No current page data found");
    }
    if (currentContentEntity.unsaved === true) {
      const isAllowed = this.deps.isActionAllowed({
        showPricingModal: true,
      });
      if (!isAllowed) {
        return;
      }
    }

    const onboardingSubstepId = resolveOnboardingSubstepIdForAction({
      action: "save-page",
      url:
        this.deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
        window.location.href,
    });
    if (onboardingSubstepId) {
      this.deps.events.emitDetached({
        type: "onboarding_completeSubsteps",
        substepIds: [onboardingSubstepId],
      });
    }

    this.setPendingSearchEntryForEntity(currentContentEntity, "running");

    const saveProcess = async (): Promise<
      ContentEntity | SaveContentReceiptOutput
    > => {
      if (
        currentContentEntity.type === "pdf" &&
        currentContentEntity.unsaved === true
      ) {
        const sourceUrl =
          this.resolveCurrentPageUrl(currentContentEntity) ||
          currentContentEntity.url;
        if (!sourceUrl) {
          throw new Error("PDF URL is required to save this document");
        }

        return savePdfUrlToLibrary({
          url: sourceUrl,
          pageInteractions: this.deps.bgModules.pageInteractions,
        });
      }

      const request = await this.buildCurrentPageSaveRequest({
        currentContentEntity,
      });

      if (params.responseMode === "content") {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user saves this page, so the save must finish after cleanup.
        return this.deps.bgModules.pageInteractions.createPageFromData(request);
      }

      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user saves this page, so the save must finish after cleanup.
      return this.deps.bgModules.pageInteractions.saveContentEntity({
        ...request,
        data: getUnsavedContentEntitySaveData({
          ...currentContentEntity,
          ...request.data,
          normalized_url: normalizeUrl(request.data.url),
        } as ContentEntity),
        responseMode: "receipt",
      });
    };

    const handleSuccess = async ({
      savedEntity,
    }: {
      savedEntity: ContentEntity;
    }) => {
      if (savedEntity.id !== currentContentEntity.id) {
        this.deps.removePendingSearchEntry(currentContentEntity.id);
      }
      this.setPendingSearchEntryForEntity(savedEntity, "success");
      if (this.state.currentContentEntity === currentContentEntity.id) {
        this.applySavedCurrentPageEntity(currentContentEntity, savedEntity);
      }

      this.scheduleEntitlementsRefreshAfterSave();
    };

    const handleFailure = (error: unknown) => {
      this.deps.removePendingSearchEntry(currentContentEntity.id);

      this.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "cs-save-current-page-failed",
          errorClass: "red",
        },
      });

      if (this.deps.checkExtensionValidity()) {
        return;
      }

      emitErrorToContentScript({
        logger: this.deps.services.logger,
        events: this.deps.events,
        message: formatSavePageErrorMessage(error),
        errorCategory: "red",
      });
    };

    const execute = () =>
      this.deps.runContentEntitySaveProcess({
        sourceEntity: currentContentEntity,
        optimisticEntity: {
          ...currentContentEntity,
          unsaved: false,
        } as ContentEntity,
        rollbackEntity: currentContentEntity,
        saveOperation: saveProcess,
        onSuccess: handleSuccess,
        onFailure: ({ error }) => handleFailure(error),
      });

    if (!params.awaitResult) {
      void execute().catch(() => undefined);
      return;
    }

    if (params.blockTab) {
      return this.deps.withTabBlocking(execute);
    }

    return execute();
  }

  /** Reads the credits again a while after the latest save. A stop cancels it. */
  private scheduleEntitlementsRefreshAfterSave(): void {
    void runTask({
      name: "refreshEntitlementsAfterSave",
      deps: this.deps,
      signal: this.entitlementsRefresh.start(),
      task: () => this.refreshEntitlementsAfterSaveEffect(),
    });
  }

  private refreshEntitlementsAfterSaveEffect(): Effect.Effect<void> {
    return Effect.sleep(SAVE_ENTITLEMENTS_REFRESH_DELAY_MS).pipe(
      Effect.andThen(
        Effect.tryPromise({
          try: () => this.deps.refreshEntitlementsOnce(),
          catch: (error) => error,
        }),
      ),
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.sync(() => {
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "cs-refresh-entitlements-after-save-failed",
              errorClass: "yellow",
            },
          });
          emitErrorToContentScript({
            events: this.deps.events,
            logger: this.deps.services.logger,
            message: "Could not refresh credit information after saving.",
          });
        }),
      ),
    );
  }

  /** The source reference that a note save on the current page sends. */
  async buildSourceContentUnsavedReferenceForNoteSave(
    targetContentId: ContentEntity["id"],
  ): Promise<SaveContentUnsavedReference | undefined> {
    const currentContentEntity = this.deps.resolveCurrentContentEntity();
    if (
      this.state.currentContentEntity !== targetContentId ||
      currentContentEntity == null
    ) {
      return undefined;
    }

    const hasPendingCurrentEntitySave =
      this.deps.hasInFlightSourceContentSave(targetContentId);

    if (currentContentEntity.unsaved !== true && !hasPendingCurrentEntitySave) {
      if (
        currentContentEntity.type !== "web" ||
        typeof currentContentEntity.external_id !== "string" ||
        currentContentEntity.external_id.length === 0
      ) {
        return undefined;
      }

      const userId = this.state.user?.id;
      if (!userId) {
        return undefined;
      }

      const request = await this.buildCurrentPageSaveRequest({
        currentContentEntity,
      });
      const externalId =
        typeof request.data.external_id === "string" &&
        request.data.external_id.length > 0
          ? request.data.external_id
          : currentContentEntity.external_id;
      const publicWebScope =
        (request.data as Partial<PageEntity>).public_web_scope ??
        (currentContentEntity as Partial<PageEntity>).public_web_scope;
      const { contentId: currentLocalContentId } =
        await generateDeterministicCurrentPageIds(this.state.user?.id, {
          contentType: "web",
          externalId,
          publicWebScope,
        });
      if (currentContentEntity.id === currentLocalContentId) {
        return undefined;
      }

      return {
        clientReferenceId: targetContentId,
        entity: {
          ...request.data,
          id: currentContentEntity.id,
          type: "web",
        } as SaveContentUnsavedReference["entity"],
      };
    }

    const request = await this.buildCurrentPageSaveRequest({
      currentContentEntity,
    });
    return {
      clientReferenceId: targetContentId,
      entity: {
        ...request.data,
        type: currentContentEntity.type,
      } as SaveContentUnsavedReference["entity"],
    };
  }
}
