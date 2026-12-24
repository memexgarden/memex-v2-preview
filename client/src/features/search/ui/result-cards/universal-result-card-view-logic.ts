import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import { toastManager } from "@/features/core/ui/coss/toast";
import type {
  AnnotationEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import { getContentEntityReferenceIds } from "@app/common/features/page-interactions/types";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import { buildLoadedContentEntityCacheEntries } from "@/features/core/utils/content-entity-cache";
import {
  createContentEntityResolverFromState,
  type MemexContentEntityResolver,
} from "@/features/core/utils/content-entity-resolver";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { SearchResultEntity } from "../search-container/logic";
import type { SearchLogicDependencies } from "../search-container/search-logic-types";
import { getPublicAssetUrl } from "@app/common/features/image-support/utils/image-url";
import { buildAnnotationCopyText } from "@/features/core/utils/annotation-export";
import type { ClipboardServiceInterface } from "@/features/ui-environment/services/types";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { resolveEntityFromCache } from "@/features/core/utils/content-entity";
import type { FrontendLogicProps } from "@/features/core/logic/types";
import {
  getMissingQuotedContentReference,
  getEntityShareUrl,
} from "./result-card-references";

interface UniversalResultCardViewLogicDependencies {
  resolvedEntityKey: string;
  passedEntity?: ContentEntity;
  contentId?: string;
  rawContentEntitiesById: Record<string, ContentEntity>;
  searchBgModule?: Partial<
    Pick<
      ExtUIContextType["bgModules"]["search"],
      "getNonPrivateContentEntitiesByIds"
    >
  >;
  addContentEntitiesToCache?: (entities: ContentEntity[]) => void;
  errorHandling?: ExtUIContextType["bgModules"]["errorHandling"];
  displayContext?: SearchLogicDependencies["displayContext"];
  emitEvent: ExtUIContextType["events"]["emitDetached"];
  onSegmentClick?: (offset: number) => void;
  openVideoMiniPlayer?: ExtUIContextType["globalLogic"]["openVideoMiniPlayer"];
}

export type UniversalResultCardCopyContext = {
  entity: SearchResultEntity;
  services: ExtUIContextType["services"] | undefined;
  bgModules: ExtUIContextType["bgModules"] | undefined;
  contentEntitiesById: Record<string, ContentEntity>;
  referencesByContentEntityId: ExtUIContextType["globalState"]["referencesByContentEntityId"];
  currentUserId: string | undefined;
};

function buildPublicImageReferenceUrl(
  publicToken: string,
  runtimeConfig: ExtUIContextType["services"]["runtimeConfig"],
): string {
  return getPublicAssetUrl(
    {
      path: `image/${encodeURIComponent(publicToken)}`,
    },
    runtimeConfig,
  );
}

interface UniversalResultCardViewLogicState {
  loadedContentEntitiesById: Record<string, ContentEntity>;
  polledEntity: SearchResultEntity | null;
  quoteLoadReferenceId: string | null;
  quoteLoadState: TaskState;
  quoteLoadError: string | null;
  copyEmbeddedNoteLinkState: TaskState;
  copyEmbeddedNoteLinkError: string | null;
}

interface UniversalResultCardViewLogicDeps extends FrontendLogicProps<
  never,
  "browserNavigation"
> {
  initialInputs: UniversalResultCardViewLogicDependencies;
}

export class UniversalResultCardViewLogic extends Logic<
  UniversalResultCardViewLogicDeps,
  UniversalResultCardViewLogicState
> {
  private hasReportedPdfPollFailure = false;
  private lastFinishedQuoteLoadReferenceId: string | null = null;
  private fallbackContentEntityResolver: {
    globalLogic: ExtUIContextType["globalLogic"];
    resolver: MemexContentEntityResolver;
  } | null = null;

  constructor(deps: UniversalResultCardViewLogicDeps) {
    super({
      deps,
      initialState: {
        loadedContentEntitiesById: {},
        polledEntity: null,
        quoteLoadReferenceId: null,
        quoteLoadState: "pristine",
        quoteLoadError: null,
        copyEmbeddedNoteLinkState: "pristine",
        copyEmbeddedNoteLinkError: null,
      },
    });
  }

  openChatThread = ({
    event,
    agentSessionId,
  }: {
    event?: { stopPropagation(): void };
    agentSessionId: string;
  }): void => {
    event?.stopPropagation();
    const { displayContext, emitEvent } = this.currentInputs;
    if (displayContext === "dashboard") {
      emitEvent({
        type: "dashboardRouteRequested",
        route: "agent-chat",
        agentSessionId,
      });
      return;
    }
    emitEvent({
      type: "sidebarOpen",
      tab: "agent-chat",
      agentSessionId,
    });
  };

  handleYoutubeSegmentClick = ({
    offset,
    youtubeId,
  }: {
    offset: number;
    youtubeId: string;
  }): void => {
    const { onSegmentClick, openVideoMiniPlayer } = this.currentInputs;
    if (onSegmentClick) {
      onSegmentClick(offset);
      return;
    }
    if (openVideoMiniPlayer == null) {
      return;
    }
    const { browserNavigation } = this.deps.services;
    const targetTime = Math.floor(offset);
    const currentYoutubeId = extractYoutubeIdFromUrl(
      browserNavigation.getCurrentUrl(),
    );
    if (currentYoutubeId === youtubeId) {
      void openVideoMiniPlayer(youtubeId, targetTime);
      return;
    }
    browserNavigation.openInNewTab(
      `https://www.youtube.com/watch?v=${youtubeId}&t=${targetTime}`,
    );
  };

  protected async onInitialize(): Promise<void> {
    if (this.state.quoteLoadState !== "running") {
      // executeTask restores the previous status after an interruption.
      this.setState({
        quoteLoadReferenceId: this.lastFinishedQuoteLoadReferenceId,
      });
    }
    this.loadMissingQuotedContentOfEntity();
  }

  protected onInputsChange(
    previous: Readonly<UniversalResultCardViewLogicDependencies>,
  ): void {
    if (previous.resolvedEntityKey !== this.currentInputs.resolvedEntityKey) {
      this.setPolledEntity(null);
    }
    this.loadMissingQuotedContentOfEntity();
  }

  private loadMissingQuotedContentOfEntity(): void {
    if (this.signal.aborted || this.state.quoteLoadState === "running") {
      return;
    }
    const {
      passedEntity,
      contentId,
      rawContentEntitiesById,
      searchBgModule,
      addContentEntitiesToCache,
    } = this.currentInputs;
    const contentEntitiesById = {
      ...rawContentEntitiesById,
      ...this.state.loadedContentEntitiesById,
    };
    const entity =
      this.state.polledEntity ??
      (passedEntity ||
        (contentId
          ? resolveEntityFromCache(contentEntitiesById, contentId)
          : undefined));
    if (entity == null) {
      return;
    }
    const missingQuotedContent = getMissingQuotedContentReference({
      entity,
      contentEntitiesById,
    });
    const getNonPrivateContentEntitiesByIds =
      searchBgModule?.getNonPrivateContentEntitiesByIds;
    if (
      missingQuotedContent == null ||
      missingQuotedContent.id === this.lastFinishedQuoteLoadReferenceId ||
      getNonPrivateContentEntitiesByIds == null
    ) {
      return;
    }
    const signal = this.signal;
    void this.executeTask("quoteLoad", () =>
      Effect.gen({ self: this }, function* () {
        this.setState({ quoteLoadReferenceId: missingQuotedContent.id });
        const entities = yield* cacheRead(() =>
          getNonPrivateContentEntitiesByIds({ ids: [missingQuotedContent.id] }),
        );
        if (signal.aborted) return;
        const loadedEntitiesById = Object.fromEntries(
          buildLoadedContentEntityCacheEntries(entities),
        );
        const quotedEntity = resolveEntityFromCache(
          loadedEntitiesById,
          missingQuotedContent.id,
        );
        if (quotedEntity?.type !== missingQuotedContent.expectedType) {
          return;
        }
        addContentEntitiesToCache?.(
          Array.from(new Set(Object.values(loadedEntitiesById))),
        );
        this.mergeLoadedContentEntities(loadedEntitiesById);
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            this.captureError(error, "result-card:load-quoted-content");
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (!signal.aborted) {
              this.lastFinishedQuoteLoadReferenceId = missingQuotedContent.id;
            }
          }),
        ),
      ),
    ).then(() => {
      if (!signal.aborted) this.loadMissingQuotedContentOfEntity();
    });
  }

  private captureError(
    error: unknown,
    context: string,
    errorHandling = this.currentInputs.errorHandling,
  ): void {
    errorHandling?.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }

  mergeLoadedContentEntities = (
    loadedContentEntitiesById: Record<string, ContentEntity>,
  ): void => {
    this.setState({
      loadedContentEntitiesById: {
        ...this.state.loadedContentEntitiesById,
        ...loadedContentEntitiesById,
      },
    });
    this.loadMissingQuotedContentOfEntity();
  };

  setPolledEntity = (polledEntity: SearchResultEntity | null): void => {
    if (Object.is(this.state.polledEntity, polledEntity)) {
      return;
    }
    this.setState({ polledEntity });
    this.loadMissingQuotedContentOfEntity();
  };

  pollPdfIndexingStatus = (params: {
    bgModules: ExtUIContextType["bgModules"];
    contentId: string;
    isCancelled: () => boolean;
    addContentEntitiesToCache:
      ((entities: ContentEntity[]) => void) | undefined;
  }): Promise<void> => {
    const { bgModules, contentId, isCancelled } = params;
    return runBoundaryEffect(
      cacheRead(() =>
        bgModules.pageInteractions.getContentEntities({
          contentIds: [contentId],
        }),
      ).pipe(
        Effect.flatMap(([updatedEntity]) =>
          Effect.try({
            try: () => {
              this.hasReportedPdfPollFailure = false;
              if (isCancelled() || updatedEntity == null) return;
              params.addContentEntitiesToCache?.([updatedEntity]);
              this.setPolledEntity(updatedEntity as SearchResultEntity);
            },
            catch: (error) => error,
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            // The poll repeats every few seconds, so one outage gives one report.
            if (isCancelled() || this.hasReportedPdfPollFailure) return;
            this.hasReportedPdfPollFailure = true;
            this.captureError(
              error,
              "result-card:refresh-pdf-status",
              bgModules.errorHandling,
            );
          }),
        ),
      ),
    );
  };

  private getPublicToken(params: {
    bgModules: ExtUIContextType["bgModules"] | undefined;
    contentId: string;
    unavailableMessage: string;
  }): Effect.Effect<string | undefined, unknown> {
    const ensureSharedLibraryEntryLink =
      params.bgModules?.search.ensureSharedLibraryEntryLink;
    if (!ensureSharedLibraryEntryLink) {
      return Effect.fail(new Error(params.unavailableMessage));
    }
    return Effect.tryPromise({
      try: () =>
        ensureSharedLibraryEntryLink({
          contentId: params.contentId,
          accessMode: "public_link",
        }),
      catch: (error) => error,
    }).pipe(Effect.map((link) => link.publicToken));
  }

  private getImageCopyText(
    { entity, bgModules }: UniversalResultCardCopyContext,
    runtimeConfig: ExtUIContextType["services"]["runtimeConfig"],
  ): Effect.Effect<string, unknown> {
    return this.getPublicToken({
      bgModules,
      contentId: entity.id,
      unavailableMessage: "Image sharing is unavailable",
    }).pipe(
      Effect.flatMap((publicToken) =>
        publicToken
          ? Effect.succeed(
              buildPublicImageReferenceUrl(publicToken, runtimeConfig),
            )
          : Effect.fail(new Error("Public image link token was not returned")),
      ),
    );
  }

  private readCopyResultText(
    params: UniversalResultCardCopyContext,
  ): Effect.Effect<string | null, unknown> {
    const { entity, services } = params;
    if (services == null) return Effect.succeed(null);
    if (entity.type === "image") {
      return this.getImageCopyText(params, services.runtimeConfig);
    }
    return Effect.try({
      try: () => this.buildCopyResultText(params, services.runtimeConfig),
      catch: (error) => error,
    });
  }

  private buildCopyResultText(
    params: UniversalResultCardCopyContext,
    runtimeConfig: ExtUIContextType["services"]["runtimeConfig"],
  ): string | null {
    const {
      entity,
      contentEntitiesById,
      referencesByContentEntityId,
      currentUserId,
    } = params;
    const context = {
      runtimeConfig,
      userId: currentUserId,
      getParentEntity: (id: string) =>
        contentEntitiesById[id] as ContentEntity | undefined,
      getRelatedContentIds: (id: string) =>
        getContentEntityReferenceIds(
          referencesByContentEntityId[id]?.contentEntityIds,
        ),
    };
    if (entity.type === "annotation") {
      return buildAnnotationCopyText({
        ...context,
        entity,
        contentEntitiesById,
        relatedContentIds: context.getRelatedContentIds(entity.id),
      });
    }
    return getEntityShareUrl({ ...context, entity });
  }

  private writeText = (
    clipboard: ClipboardServiceInterface | undefined,
    text: string,
  ): Effect.Effect<void, unknown> =>
    Effect.tryPromise({
      try: async () => {
        if (!clipboard) {
          throw new Error("Clipboard service is not configured");
        }
        await copyTextToClipboard(clipboard, text, {
          allowPermissionPrompt: true,
        });
      },
      catch: (error) => error,
    });

  getCopyResultText = (
    params: UniversalResultCardCopyContext,
  ): Promise<string | null> =>
    runBoundaryEffect(this.readCopyResultText(params));

  /** Rejects when the copy fails. The copy action of the card reports it. */
  copyResult = (params: UniversalResultCardCopyContext): Promise<boolean> =>
    runBoundaryEffect(
      this.readCopyResultText(params).pipe(
        Effect.flatMap((text) =>
          text
            ? this.writeText(params.services?.clipboard, text).pipe(
                Effect.as(true),
              )
            : Effect.succeed(false),
        ),
      ),
    );

  copyEmbeddedNoteLink = async (params: {
    entity: AnnotationEntity;
    bgModules: ExtUIContextType["bgModules"] | undefined;
    clipboard: ClipboardServiceInterface | undefined;
  }): Promise<boolean> => {
    const { entity, bgModules } = params;
    const signal = this.signal;
    let didCopy = false;
    await this.executeTask("copyEmbeddedNoteLink", () =>
      Effect.gen({ self: this }, function* () {
        const url = new URL(
          getMemexUrl(`/note/${encodeURIComponent(entity.id)}`),
        );
        if (entity.private === true) {
          const key = yield* this.getPublicToken({
            bgModules,
            contentId: entity.id,
            unavailableMessage: "Note sharing is unavailable",
          });
          if (key) url.searchParams.set("key", key);
        }
        yield* this.writeText(params.clipboard, url.toString());
        didCopy = true;
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            this.captureError(
              error,
              "result-card:copy-note-link",
              bgModules?.errorHandling,
            );
            if (!signal.aborted) {
              toastManager.add({
                title: "Could not copy note link",
                type: "error",
              });
            }
          }),
        ),
        // The link that the user asked for finishes, and reports its failure,
        // also when the card has closed.
        Effect.uninterruptible,
      ),
    );
    return didCopy;
  };

  getFallbackContentEntityResolver(
    globalLogic: ExtUIContextType["globalLogic"] | undefined,
  ): MemexContentEntityResolver | undefined {
    if (globalLogic == null) {
      return undefined;
    }
    if (
      this.fallbackContentEntityResolver == null ||
      this.fallbackContentEntityResolver.globalLogic !== globalLogic
    ) {
      this.fallbackContentEntityResolver = {
        globalLogic,
        resolver: createContentEntityResolverFromState(() => globalLogic.state),
      };
    }
    return this.fallbackContentEntityResolver.resolver;
  }
}
