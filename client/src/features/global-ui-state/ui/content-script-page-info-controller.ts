import { Effect, Fiber, Result } from "effect";
import { type CachedContentEntity } from "./base-global-ui-logic";
import type { ContentScriptGlobalUIState } from "./content-script-logic-types";
import { ContentType } from "@app/common/features/page-interactions/types";
import { emitErrorToContentScript } from "@/features/core/live/content-script/events";
import { normalizeCurrentPageTitle } from "@/features/core/utils/current-page-title";
import {
  getTweetIdFromUrl,
  getTwitterHandleFromUrl,
} from "@app/common/features/social-media/utils/twitter-url";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import {
  detectContentType,
  getContentIdForUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import { isSharedContentType } from "@app/common/features/core/utils/content/content-id-policy";
import { generateDeterministicCurrentPageIds } from "./current-page-id";
import {
  hydrateUnsavedTwitterMetadata,
  hydrateUnsavedYoutubeMetadata,
} from "./unsaved-page-metadata";
import {
  resolveViewerRouteTargetEntity,
  tryAsync,
} from "./content-script-save-helpers";
import type { ContentScriptPartDeps } from "./content-script-parts";

type ContentScriptPageInfoControllerDeps = Pick<
  ContentScriptPartDeps,
  | "applySavedCurrentPageEntity"
  | "bgModules"
  | "events"
  | "getInputs"
  | "getPageKey"
  | "getSignal"
  | "getState"
  | "loadNotesForContentId"
  | "resolveCurrentContentEntity"
  | "services"
  | "setState"
  | "updatePageReadyForStorageOps"
>;

/**
 * Runs a read that can take longer than the page load, until the page changes
 * or the content script stops.
 */
function runForPage(read: Effect.Effect<void, unknown>, signal: AbortSignal) {
  void Effect.runPromise(read, { signal }).catch((error) => {
    if (!signal.aborted) throw error;
  });
}

/**
 * Loads the page info of the current page: a viewer route entity, or a
 * provisional unsaved entity that the saved page status replaces.
 */
export class ContentScriptPageInfoController {
  constructor(private readonly deps: ContentScriptPageInfoControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private async createUnsavedSharedContentEntity(params: {
    contentType: ContentType;
    url: string;
    externalId: string;
  }): Promise<CachedContentEntity> {
    const { contentType, url, externalId } = params;
    const signal = this.signal;
    const { contentId } = await generateDeterministicCurrentPageIds(
      this.state.user?.id,
      {
        contentType,
        externalId,
      },
    );
    const now = Date.now();

    const entity = {
      id: contentId,
      external_id: externalId,
      type: contentType,
      url,
      user_id: this.state.user?.id || "",
      tag_ids: [],
      created_at: now,
      updated_at: now,
    } as unknown as CachedContentEntity;

    if (contentType === "twitter" && !signal.aborted) {
      const tweetMetadata =
        this.deps.services.twitter.getTweetMetadata(externalId);
      return {
        ...entity,
        title:
          tweetMetadata?.title ??
          tweetMetadata?.text ??
          normalizeCurrentPageTitle(document.title),
        text: tweetMetadata?.text ?? "",
        author_name: tweetMetadata?.author_name ?? "",
        author_handle:
          tweetMetadata?.author_handle ?? getTwitterHandleFromUrl(url) ?? "",
        media: [],
        ...(tweetMetadata?.author_id
          ? { author_id: tweetMetadata.author_id }
          : {}),
        ...(tweetMetadata?.author_profile_image_url
          ? {
              author_profile_image_url: tweetMetadata.author_profile_image_url,
            }
          : {}),
        ...(tweetMetadata?.author_verified != null
          ? { author_verified: tweetMetadata.author_verified }
          : {}),
        ...(tweetMetadata?.author_verified_type
          ? {
              author_verified_type: tweetMetadata.author_verified_type,
            }
          : {}),
        ...(tweetMetadata?.published_at != null
          ? { published_at: tweetMetadata.published_at }
          : {}),
      } as CachedContentEntity;
    }

    if (contentType !== "youtube") {
      return entity;
    }

    return {
      ...entity,
      title: normalizeCurrentPageTitle(document.title),
      description: "",
      published_at: now,
    } as CachedContentEntity;
  }

  loadPageInfoEffect(
    _previousTitle: string | undefined,
    url: string,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    const userId = this.state.user?.id;
    const isCurrent = () =>
      this.state.user?.id === userId &&
      this.deps.getPageKey() ===
        normalizeUrl(
          this.deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
            window.location.href,
        );
    return Effect.scoped(
      Effect.gen({ self: this }, function* () {
        const viewerTargetEntity = yield* resolveViewerRouteTargetEntity(
          url,
          this.deps.bgModules.pageInteractions,
        );
        if (signal.aborted || !isCurrent()) return;
        if (viewerTargetEntity) {
          const normalizedViewerEntity = {
            ...viewerTargetEntity,
            ...((viewerTargetEntity as { title?: string | null }).title != null
              ? {
                  title: normalizeCurrentPageTitle(
                    (
                      viewerTargetEntity as {
                        title?: string | null;
                      }
                    ).title,
                  ),
                }
              : {}),
          };

          this.deps.updatePageReadyForStorageOps(true, {
            currentContentEntity: normalizedViewerEntity.id,
            contentEntities: {
              ...this.state.contentEntities,
              [normalizedViewerEntity.id]: {
                ...normalizedViewerEntity,
                unsaved: false,
              },
            },
            csLoadState: "success",
          });
          yield* tryAsync(() =>
            this.deps.loadNotesForContentId(normalizedViewerEntity.id),
          );
          return;
        }
        if (signal.aborted) return;
        this.deps.bgModules.pageInteractions.setBadgeText("");
        const contentType = detectContentType(url);
        if (contentType === "twitter" || contentType === "twitterProfile") {
          const tweetId = getTweetIdFromUrl(url);
          const handle = getTwitterHandleFromUrl(url);
          if (
            !tweetId &&
            (handle === "home" ||
              handle === "notifications" ||
              handle === "messages" ||
              handle === "search" ||
              handle === "settings" ||
              handle === "explore" ||
              !handle)
          ) {
            this.deps.updatePageReadyForStorageOps(false, {
              csLoadState: "success",
            });
            return;
          }
        }

        const externalId = getContentIdForUrl(url);
        const normalizedUrl = normalizeUrl(url);
        if (!userId) {
          return yield* Effect.fail(new Error("User is not authenticated"));
        }
        const contentInfoFiber = yield* Effect.forkScoped(
          Effect.result(
            Effect.tryPromise({
              try: async (readSignal) =>
                (await this.deps
                  .getInputs()
                  .takePageStatus?.({ userId, externalId })) ??
                this.deps.bgModules.pageInteractions.getPersonalPageStatus(
                  { externalId, normalizedUrl },
                  { signal: readSignal },
                ),
              catch: (error) => error,
            }),
          ),
          { startImmediately: true },
        );
        yield* this.deps.services.globalUIBrowser.waitForPageLoad();
        if (signal.aborted || !isCurrent()) return;
        let provisionalContentEntity: CachedContentEntity;
        if (isSharedContentType(contentType)) {
          provisionalContentEntity = yield* tryAsync(() =>
            this.createUnsavedSharedContentEntity({
              contentType,
              url,
              externalId,
            }),
          );
        } else {
          const pageMetadata = yield* tryAsync(() =>
            this.deps.services.contentExtraction.getPageMetadata(),
          );
          if (signal.aborted || !isCurrent()) return;
          const { contentId } = yield* tryAsync(() =>
            generateDeterministicCurrentPageIds(userId, {
              contentType,
              externalId,
              publicWebScope: pageMetadata.public_web_scope,
            }),
          );
          provisionalContentEntity = {
            id: contentId,
            external_id: externalId,
            title: normalizeCurrentPageTitle(document.title),
            url: pageMetadata.url,
            normalized_url: pageMetadata.normalized_url,
            canonical_url: pageMetadata.canonical_url,
            favicon_url: pageMetadata.favicon_url,
            description: pageMetadata.description,
            keywords: pageMetadata.keywords,
            author: pageMetadata.author,
            published_at: pageMetadata.published_at,
            created_at: pageMetadata.created_at,
            updated_at: pageMetadata.updated_at,
            type: contentType,
            user_id: this.state.user?.id || "",
            tag_ids: [],
            public_web_scope: pageMetadata.public_web_scope,
            public_web_detection_evidence:
              pageMetadata.public_web_detection_evidence,
          } as CachedContentEntity;
        }

        if (signal.aborted || !isCurrent()) return;
        this.deps.updatePageReadyForStorageOps(true, {
          initialPersonalNoteCount: null,
          currentContentEntity: provisionalContentEntity.id,
          contentEntities: {
            ...this.state.contentEntities,
            [provisionalContentEntity.id]: {
              ...provisionalContentEntity,
              unsaved: true,
            },
          },
          csLoadState: "success",
        });

        const metadataDeps = {
          services: this.deps.services,
          getState: () => this.state,
          setState: (
            updates: Pick<ContentScriptGlobalUIState, "contentEntities">,
          ) => this.deps.setState(updates),
        };
        if (contentType === "youtube" || contentType === "youtubeShorts") {
          runForPage(
            hydrateUnsavedYoutubeMetadata(metadataDeps, {
              contentId: provisionalContentEntity.id,
              externalId,
              url,
              previousTitle: _previousTitle,
            }),
            signal,
          );
        } else if (contentType === "twitter") {
          runForPage(
            hydrateUnsavedTwitterMetadata(metadataDeps, {
              contentId: provisionalContentEntity.id,
              externalId,
            }),
            signal,
          );
        }

        const contentInfoResult = yield* Fiber.join(contentInfoFiber);
        if (signal.aborted || !isCurrent()) return;
        if (Result.isFailure(contentInfoResult)) {
          this.deps.setState({ initialPersonalNoteCount: undefined });
          this.deps.events.emitDetached({
            type: "showError",
            errorCategory: "yellow",
            message: "Could not load saved page status.",
          });
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error: contentInfoResult.failure,
            options: {
              context: "cs-load-saved-page-state-failed",
              errorClass: "yellow",
            },
          });
          return;
        }

        const info = contentInfoResult.success;
        const currentContentEntity = this.deps.resolveCurrentContentEntity();
        if (
          currentContentEntity?.id !== provisionalContentEntity.id ||
          currentContentEntity.unsaved !== true ||
          this.state.pendingSearchEntries[provisionalContentEntity.id]
            ?.loadState === "running"
        ) {
          this.deps.setState({ initialPersonalNoteCount: undefined });
          return;
        }

        if (info.unsaved) {
          this.deps.setState({ initialPersonalNoteCount: 0 });
        } else {
          this.deps.bgModules.pageInteractions.setBadgeText("❤️");
          this.deps.applySavedCurrentPageEntity(
            provisionalContentEntity,
            info.page,
            info.noteCount,
          );
        }

        const contentId = info.page?.id ?? provisionalContentEntity.id;
        const notesResult = yield* Effect.result(
          tryAsync(() => this.deps.loadNotesForContentId(contentId)),
        );
        if (signal.aborted || !isCurrent()) return;
        if (Result.isFailure(notesResult)) {
          // The notes loader reports the error in-page. Saving remains available.
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error: notesResult.failure,
            options: {
              context: "cs-load-page-notes-failed",
              errorClass: "yellow",
            },
          });
          return;
        }
        if (this.state.initialPersonalNoteCount === 0)
          this.deps.setState({ initialPersonalNoteCount: undefined });
      }),
    ).pipe(
      Effect.catch((error) => {
        if (signal.aborted || !isCurrent()) return Effect.void;
        this.deps.updatePageReadyForStorageOps(false, {
          csLoadState: "error",
        });
        if ((error as Error).message === "User is not authenticated") {
          return Effect.void;
        }
        emitErrorToContentScript({
          logger: this.deps.services.logger,
          events: this.deps.events,
          message: "Error loading page info: " + (error as Error).message,
          errorCategory: "yellow",
        });
        return Effect.fail(error);
      }),
    );
  }
}
