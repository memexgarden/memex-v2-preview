import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ReaderDocumentPagePart } from "@/features/in-page-ui/ui/phone-shell/types";
import type { ContentEntityTags } from "@/features/page-interactions/logic/types";
import type { ExtGlobalUIState } from "../types";
import { filterContentEntityReferences } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { SettingsGlobalLogicPluginState } from "@/features/settings/types";
import type { TagsGlobalLogicPluginState } from "@/features/tag-picker/types";
import type { ViewsGlobalLogicPluginState } from "@/features/views/types";
import type { AutoTaggingGlobalLogicPluginState } from "@/features/auto-tagging/types";
import { HighlightAnchoringGlobalLogicPluginState } from "@/features/annotations/types";
import type { OnboardingGlobalLogicPluginState } from "@/features/onboarding/types";
import { keepUnchangedCacheEntries } from "./cache-equality";
import type { CachedContentEntity } from "@/features/core/utils/content-entity-cache";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIViewerControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "events"
  | "getSignal"
  | "getState"
  | "plugins"
  | "setSharedState"
>;

function mergeStoredTags(
  existing: CachedContentEntity,
  stored: ContentEntityTags,
  failed: ReadonlySet<string>,
): Pick<CachedContentEntity, "tag_ids" | "tag_ratings"> {
  const shownIds = existing.tag_ids ?? [];
  const isShown = (id: string) =>
    failed.has(id) ? stored.tagIds.includes(id) : shownIds.includes(id);
  const tagIds = [
    ...shownIds.filter((id) => !failed.has(id) && !stored.tagIds.includes(id)),
    ...stored.tagIds.filter(isShown),
  ];
  return {
    tag_ids: tagIds,
    tag_ratings: Object.fromEntries(
      tagIds.map((id) => [
        id,
        (failed.has(id) ? stored.tagRatings : existing.tag_ratings)?.[id] ??
          null,
      ]),
    ),
  };
}

/**
 * Connects the reader document and the viewer bridge to the global UI state:
 * it applies the viewer content, the storage readiness and the bridged
 * plugin state, and scrolls the reader to a highlight.
 */
export class GlobalUIViewerController {
  constructor(private readonly deps: GlobalUIViewerControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  // Kept on the host instance, never in the state shared with a page.
  private readerDocument: {
    getPageId: () => string | undefined;
    part: ReaderDocumentPagePart;
  } | null = null;

  registerReaderDocumentPagePart = (
    getPageId: () => string | undefined,
    part: ReaderDocumentPagePart,
  ): (() => void) => {
    const document = { getPageId, part };
    this.readerDocument = document;
    const unsubscribe = this.deps.events.listen((event) => {
      if (
        event.type !== "scrollToHighlight" ||
        this.readerDocument !== document
      )
        return;
      const signal = this.signal;
      void runBoundaryEffect(
        Effect.tryPromise({
          try: () =>
            part.anchorAndScrollToSelector({ contentId: event.contentId }),
          catch: (error) => error,
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              if (this.readerDocument !== document || signal.aborted) return;
              this.reportReaderScrollFailure(error);
            }),
          ),
        ),
      );
    });
    return () => {
      unsubscribe();
      if (this.readerDocument === document) this.readerDocument = null;
    };
  };

  private reportReaderScrollFailure(error: unknown): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "Reader scroll to highlight",
        errorClass: "yellow",
      },
    });
    this.deps.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "Could not scroll to this highlight. Please try again.",
    } as ExtUIEvent);
  }

  hasReaderDocument = (): boolean => this.readerDocument !== null;

  getReaderDocumentPagePart = (
    pageId: string,
  ): ReaderDocumentPagePart | null => {
    return this.readerDocument?.getPageId() === pageId
      ? this.readerDocument.part
      : null;
  };

  /**
   * Shows the stored state of the tags whose change failed. The other tags stay,
   * because a newer change that is not stored yet can show them.
   */
  reconcileContentEntityTagCache = (
    tagsByContentId: Record<string, ContentEntityTags>,
    failedTagIds: string[],
  ): void => {
    const failed = new Set(failedTagIds);
    const currentContentEntities = this.state.contentEntities;
    const nextContentEntities: Record<string, CachedContentEntity> = {
      ...currentContentEntities,
    };
    let hasMatchedEntry = false;

    for (const [contentId, tags] of Object.entries(tagsByContentId)) {
      const existing = currentContentEntities[contentId];
      if (!existing) {
        continue;
      }
      hasMatchedEntry = true;
      nextContentEntities[contentId] = {
        ...existing,
        ...mergeStoredTags(existing, tags, failed),
      };
    }

    if (!hasMatchedEntry) {
      return;
    }

    const reconciled = keepUnchangedCacheEntries(
      currentContentEntities,
      nextContentEntities,
    );
    if (!reconciled.changed) {
      return;
    }

    this.deps.setSharedState({
      contentEntities: reconciled.entries,
    });
  };

  activateViewerContent = (
    contentEntityId: string,
    options: { publicToken?: string; readyForStorageOps?: boolean } = {},
  ): void => {
    this.deps.setSharedState({
      currentContentEntity: contentEntityId,
      ...(options.publicToken !== undefined
        ? {
            publicTokenByContentEntityId: {
              ...this.state.publicTokenByContentEntityId,
              [contentEntityId]: options.publicToken,
            },
          }
        : {}),
      ...(options.readyForStorageOps !== undefined
        ? { pageReadyForStorageOps: options.readyForStorageOps }
        : {}),
    });
  };

  setViewerStorageReady = (pageReadyForStorageOps: boolean): void => {
    this.deps.setSharedState({ pageReadyForStorageOps });
  };

  removeViewerSelectorFromCache = (selectorId: string): void => {
    const contentEntities = { ...this.state.contentEntities };
    delete contentEntities[selectorId];
    const referencesByContentEntityId = Object.fromEntries(
      Object.entries(this.state.referencesByContentEntityId).map(
        ([contentId, references]) => [
          contentId,
          {
            ...references,
            contentEntityIds: filterContentEntityReferences(
              references.contentEntityIds,
              (reference) => reference.id !== selectorId,
            ),
          },
        ],
      ),
    );
    this.deps.setSharedState({ contentEntities, referencesByContentEntityId });
  };

  applyViewerBridgeState = (update: Partial<ExtGlobalUIState>): void => {
    this.deps.setSharedState(update);
  };

  applyViewerBridgePluginState = (update: {
    settings?: Partial<SettingsGlobalLogicPluginState>;
    tags?: Partial<TagsGlobalLogicPluginState>;
    views?: Partial<ViewsGlobalLogicPluginState>;
    autoTagging?: Partial<AutoTaggingGlobalLogicPluginState>;
    highlightAnchoring?: Partial<HighlightAnchoringGlobalLogicPluginState>;
    onboarding?: Partial<OnboardingGlobalLogicPluginState>;
  }): void => {
    if (update.settings)
      this.deps.plugins.settings.applyViewerBridgeSnapshot(update.settings);
    if (update.tags)
      this.deps.plugins.tags.applyViewerBridgeSnapshot(update.tags);
    if (update.views)
      this.deps.plugins.views.applyViewerBridgeSnapshot(update.views);
    if (update.autoTagging)
      this.deps.plugins.autoTagging.applyViewerBridgeSnapshot(
        update.autoTagging,
      );
    if (update.highlightAnchoring)
      this.deps.plugins.highlightAnchoring.applyViewerBridgeSnapshot(
        update.highlightAnchoring,
      );
    if (update.onboarding)
      this.deps.plugins.onboarding.applyViewerBridgeSnapshot(update.onboarding);
  };
}
