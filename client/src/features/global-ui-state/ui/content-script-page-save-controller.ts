import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
  | "withTabBlockingEffect"
>;

type CurrentPageSaveRequest = {
  data: Partial<ContentEntity> & { url: string };
  skipFetchHydration?: boolean;
};

const tryAsync = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });
const trySync = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => error });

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

  /** Reads the page of the tab. The user's save runs it, so it always ends. */
  buildCurrentPageSaveRequest({
    currentContentEntity,
  }: {
    currentContentEntity: CachedContentEntity;
  }): Effect.Effect<CurrentPageSaveRequest, unknown> {
    const { contentExtraction } = this.deps.services;
    return Effect.gen({ self: this }, function* () {
      const { currentUrl, externalId } = yield* trySync(() => {
        const currentUrl =
          this.resolveCurrentPageUrl(currentContentEntity) ||
          window.location.href;
        const externalId =
          (currentContentEntity.url != null &&
          currentContentEntity.url !== currentUrl
            ? undefined
            : currentContentEntity.external_id) ??
          getContentIdForUrl(currentUrl);
        return { currentUrl, externalId };
      });

      if (
        currentContentEntity.type === "youtube" ||
        currentContentEntity.type === "youtubeShorts"
      ) {
        const pageMetadata = yield* tryAsync(() =>
          contentExtraction.getPageMetadata(),
        );
        const currentYoutubeEntity =
          currentContentEntity as YoutubeContentEntity;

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
        currentContentEntity.type !== "web" &&
        currentContentEntity.type !== "substack" &&
        currentContentEntity.type !== "claude"
      ) {
        return {
          data: {
            ...currentContentEntity,
            external_id: externalId,
            url: currentUrl,
          },
        };
      }

      const pageMetadata = yield* tryAsync(() =>
        contentExtraction.getPageEntityData(),
      );
      return yield* trySync(() => {
        const html = contentExtraction
          .getCurrentPageContent()
          .cleanedHtml.trim();
        const { full_text: _ignoredFullText, ...currentWebEntity } =
          currentContentEntity;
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
      });
    });
  }

  /** Sends the page for `userId`, the account that started the save. */
  private sendCurrentPage({
    currentContentEntity,
    responseMode,
    userId,
  }: {
    currentContentEntity: CachedContentEntity;
    responseMode: SaveContentResponseMode;
    userId: string | undefined;
  }): Effect.Effect<ContentEntity | SaveContentReceiptOutput, unknown> {
    const { pageInteractions } = this.deps.bgModules;
    return Effect.gen({ self: this }, function* () {
      if (
        currentContentEntity.type === "pdf" &&
        currentContentEntity.unsaved === true
      ) {
        return yield* tryAsync(async () =>
          savePdfUrlToLibrary({
            url:
              this.resolveCurrentPageUrl(currentContentEntity) ||
              currentContentEntity.url ||
              "",
            pageInteractions,
            expectedUserId: userId,
          }),
        );
      }

      const request = yield* this.buildCurrentPageSaveRequest({
        currentContentEntity,
      });
      if (responseMode === "content") {
        return yield* tryAsync(() =>
          pageInteractions.createPageFromData({
            ...request,
            expectedUserId: userId,
          }),
        );
      }
      return yield* tryAsync(async () =>
        pageInteractions.saveContentEntity({
          ...request,
          data: getUnsavedContentEntitySaveData({
            ...currentContentEntity,
            ...request.data,
            normalized_url: normalizeUrl(request.data.url),
          } as ContentEntity),
          responseMode: "receipt",
          expectedUserId: userId,
        }),
      );
    });
  }

  runCurrentPageSave(params: {
    awaitResult: boolean;
    blockTab: boolean;
    responseMode: SaveContentResponseMode;
  }): Effect.Effect<ContentEntity | undefined, unknown> {
    return Effect.gen({ self: this }, function* () {
      const currentContentEntity = this.deps.resolveCurrentContentEntity();
      if (!currentContentEntity) {
        return yield* Effect.fail(new Error("No current page data found"));
      }
      if (
        currentContentEntity.unsaved === true &&
        !this.deps.isActionAllowed({ showPricingModal: true })
      ) {
        return undefined;
      }
      const userId = this.state.user?.id;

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

      const execute = () =>
        this.deps.runContentEntitySaveProcess({
          sourceEntity: currentContentEntity,
          optimisticEntity: {
            ...currentContentEntity,
            unsaved: false,
          } as ContentEntity,
          rollbackEntity: currentContentEntity,
          saveOperation: () =>
            runBoundaryEffect(
              this.sendCurrentPage({
                currentContentEntity,
                responseMode: params.responseMode,
                userId,
              }),
            ),
          onSuccess: async ({ savedEntity }) =>
            this.showSavedCurrentPage(currentContentEntity, savedEntity),
          onFailure: ({ error }) =>
            this.reportCurrentPageSaveFailure(currentContentEntity, error),
        });

      if (!params.awaitResult) {
        // The save process reports its own failure.
        void execute().catch(() => undefined);
        return undefined;
      }
      const save = tryAsync(execute);
      return yield* params.blockTab
        ? this.deps.withTabBlockingEffect(save)
        : save;
    });
  }

  private showSavedCurrentPage(
    currentContentEntity: CachedContentEntity,
    savedEntity: ContentEntity,
  ): void {
    if (savedEntity.id !== currentContentEntity.id) {
      this.deps.removePendingSearchEntry(currentContentEntity.id);
    }
    this.setPendingSearchEntryForEntity(savedEntity, "success");
    if (this.state.currentContentEntity === currentContentEntity.id) {
      this.applySavedCurrentPageEntity(currentContentEntity, savedEntity);
    }

    this.scheduleEntitlementsRefreshAfterSave();
  }

  private reportCurrentPageSaveFailure(
    currentContentEntity: CachedContentEntity,
    error: unknown,
  ): void {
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
  buildSourceContentUnsavedReferenceForNoteSave(
    targetContentId: ContentEntity["id"],
  ): Effect.Effect<SaveContentUnsavedReference | undefined, unknown> {
    return Effect.gen({ self: this }, function* () {
      const currentContentEntity = this.deps.resolveCurrentContentEntity();
      if (
        this.state.currentContentEntity !== targetContentId ||
        currentContentEntity == null
      ) {
        return undefined;
      }

      const hasPendingCurrentEntitySave =
        this.deps.hasInFlightSourceContentSave(targetContentId);

      if (
        currentContentEntity.unsaved !== true &&
        !hasPendingCurrentEntitySave
      ) {
        if (
          currentContentEntity.type !== "web" ||
          typeof currentContentEntity.external_id !== "string" ||
          currentContentEntity.external_id.length === 0
        ) {
          return undefined;
        }

        // The account that writes the note. It can change during the read.
        const userId = this.state.user?.id;
        if (!userId) {
          return undefined;
        }

        const request = yield* this.buildCurrentPageSaveRequest({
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
        const { contentId: currentLocalContentId } = yield* tryAsync(() =>
          generateDeterministicCurrentPageIds(userId, {
            contentType: "web",
            externalId,
            publicWebScope,
          }),
        );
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

      const request = yield* this.buildCurrentPageSaveRequest({
        currentContentEntity,
      });
      return {
        clientReferenceId: targetContentId,
        entity: {
          ...request.data,
          type: currentContentEntity.type,
        } as SaveContentUnsavedReference["entity"],
      };
    });
  }
}
