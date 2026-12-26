import { Cause, Effect } from "effect";
import { LatestRequest } from "@/features/core/logic/latest-request";
import { getAnnotationMentionUsersForSelector } from "../utils/highlight-mention-users";
import { PageHighlights } from "./page-highlights";
import {
  findAnnotationsBySelectorId,
  isSelectorOnCurrentPage,
} from "../utils/selector-context";
import type {
  HighlightAnchoringGlobalLogicPluginDependencies,
  HighlightAnchoringGlobalState,
} from "../ui/highlight-anchoring-types";
import { createHighlightRenderInputs } from "../ui/highlight-render-inputs";
import { createPageHighlightSelector } from "../ui/create-page-highlight-selector";
import { jumpToHighlight, reportJumpFailure } from "../ui/jump-to-highlight";
import { saveMovedDrawingSelectorEffect } from "../ui/save-moved-drawing-selector";
import { selectRenderedHighlight } from "../ui/select-rendered-highlight";
import { startUnanchoredHighlightRetries } from "../ui/unanchored-highlight-retry";
import {
  getAutoRenderableSelectors,
  getSelectorsForViewerDocument,
} from "../utils/renderable-selectors";
import type { HighlightElement } from "@/features/annotations/utils/highlighter";
import type { HighlightAnchoringGlobalLogicPluginState } from "../types";
import type { JSONContent } from "@tiptap/core";
import type {
  AnnotationEntity,
  DrawingSelectorEntity,
  SelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import { getSelectorEntitiesFromContentEntities } from "@app/common/features/core/utils/content/content-entity-utils";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import { isMemexPage } from "@/features/core/utils/memex-url-utils";
import {
  resolveHighlightColorValue,
  resolveSelectorHighlightColorValue,
} from "@/features/core/utils/annotation-colors/highlight-colors";

type RenderHighlightsOptions = {
  allowTextChunkSelectors?: boolean;
  reconcilePage?: boolean;
};

const DOM_RENDERED_SELECTOR_TYPES = new Set<SelectorEntity["selector_type"]>([
  "text_selector",
  "image",
  "drawing",
]);

export class HighlightAnchoringGlobalPlugin extends LogicPlugin<
  HighlightAnchoringGlobalLogicPluginDependencies,
  HighlightAnchoringGlobalLogicPluginState
> {
  private readonly pageHighlights = new PageHighlights();
  private readonly jumps = new LatestRequest(() => this.signal);
  private unanchoredHighlightRetryGeneration = 0;
  private stopUnanchoredHighlightRetries: (() => void) | null = null;

  private get globalState(): Readonly<HighlightAnchoringGlobalState> {
    return this.deps.getGlobalState();
  }

  private shouldSkipMemexPageAnchoring(): boolean {
    const { browser } = this.deps;
    const pageUrl = browser.getPageUrl();
    return (
      pageUrl != null && isMemexPage(pageUrl) && !browser.hasViewerIntegration()
    );
  }

  applyViewerBridgeSnapshot(
    update: Partial<HighlightAnchoringGlobalLogicPluginState>,
  ): void {
    this.setState(update);
  }

  constructor(deps: HighlightAnchoringGlobalLogicPluginDependencies) {
    super({
      deps,
      initialState: {
        renderedHighlights: new Map(),
        showOnlyMyNotes: false,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.listen(this.deps.events, (e) => {
      if (e.type === "highlightColorSettingChange") {
        this.refreshHighlightColors();
      } else if (
        e.type === "rerenderHighlights" ||
        e.type === "annotationVisibilityModeChanged"
      ) {
        if (e.type === "annotationVisibilityModeChanged") {
          this.setState({ showOnlyMyNotes: e.showOnlyMyNotes });
        }
        void this.rerenderHighlightsForCurrentState().catch(
          this.reportRenderFailure,
        );
      } else if (e.type === "scrollToHighlight") {
        void this.anchorAndScrollToSelector(e.contentId);
      } else if (e.type === "removeHighlight") {
        this.removeHighlight(e.contentId);
      } else if (e.type === "clearRenderedHighlights") {
        this.clearRenderedHighlights();
      }
    });
  }

  protected async onCleanup(): Promise<void> {
    this.clearRenderedHighlights();
  }

  setRenderedHighlights(
    renderedHighlights: HighlightAnchoringGlobalLogicPluginState["renderedHighlights"],
  ): void {
    for (const [id, nodes] of renderedHighlights) {
      if (this.state.renderedHighlights.get(id) !== nodes) {
        this.pageHighlights.remove(id);
      }
    }
    this.setState({ renderedHighlights: new Map(renderedHighlights) });
  }

  clearRenderedHighlights() {
    this.pageHighlights.clear();
    this.cancelUnanchoredHighlightRetries();
    const { renderedHighlights } = this.state;
    if (renderedHighlights.size > 0) {
      const { annotations } = this.deps;
      for (const highlights of renderedHighlights.values()) {
        if (highlights.length > 0) {
          annotations.removeHighlights(highlights);
        }
      }
    }

    this.setState({ renderedHighlights: new Map() });
  }

  private getRenderableSelectorsForCurrentViewer(
    selectors: SelectorEntity[],
  ): SelectorEntity[] {
    if (!this.deps.browser.hasViewerIntegration()) {
      return selectors;
    }

    return getSelectorsForViewerDocument({
      contentEntities: this.globalState.contentEntities,
      currentContentEntityId: this.globalState.currentContentEntity,
      selectors,
    });
  }

  private getAutoRenderableSelectorsForCurrentViewer(
    selectors: SelectorEntity[],
  ): SelectorEntity[] {
    return getAutoRenderableSelectors(
      this.getRenderableSelectorsForCurrentViewer(selectors),
    );
  }

  private getVisibleSelectorsForCurrentMode(
    selectors: SelectorEntity[],
  ): SelectorEntity[] {
    if (!this.state.showOnlyMyNotes) {
      return selectors;
    }

    return selectors.filter((selector) =>
      this.isSelectorLinkedToCurrentUser(selector),
    );
  }

  private getVisibleAutoRenderableSelectorsForCurrentState(): SelectorEntity[] {
    const selectorEntities = getSelectorEntitiesFromContentEntities(
      this.globalState.contentEntities,
    );
    const renderableSelectors = this.getAutoRenderableSelectorsForCurrentViewer(
      Object.values(selectorEntities),
    );
    return this.getVisibleSelectorsForCurrentMode(renderableSelectors);
  }

  private reportRenderFailure = (error: unknown): void => {
    if (this.signal.aborted) return;
    this.deps.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "annotations:render-highlights",
        errorClass: "yellow",
      },
    });
    this.deps.events.emitDetached({
      type: "showError",
      errorCategory: "yellow",
      message: "Failed to display highlights.",
    });
  };

  private rerenderHighlightsForCurrentStateEffect(): Effect.Effect<
    void,
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const visibleSelectors =
        this.getVisibleAutoRenderableSelectorsForCurrentState();

      const reconcilePage = this.isOrdinaryExtensionPage();
      if (reconcilePage) {
        this.cancelUnanchoredHighlightRetries();
      } else {
        this.clearRenderedHighlights();
      }
      const retryGeneration = this.unanchoredHighlightRetryGeneration;
      const { signal } = this;
      yield* this.renderHighlightsEffect(visibleSelectors, {
        reconcilePage,
      });
      if (signal.aborted) return;
      this.retryUnanchoredHighlightsWhileDomChanges(retryGeneration);
    });
  }

  rerenderHighlightsForCurrentState(): Promise<void> {
    return Effect.runPromise(this.rerenderHighlightsForCurrentStateEffect());
  }

  private isOrdinaryExtensionPage(): boolean {
    return (
      !this.deps.buildFlags.isWebApp &&
      !this.deps.browser.hasViewerIntegration()
    );
  }

  private cancelUnanchoredHighlightRetries(): void {
    this.unanchoredHighlightRetryGeneration += 1;
    this.stopUnanchoredHighlightRetries?.();
    this.stopUnanchoredHighlightRetries = null;
  }

  private getUnanchoredSelectorsForCurrentState(): SelectorEntity[] {
    return this.getVisibleAutoRenderableSelectorsForCurrentState().filter(
      (selector) =>
        DOM_RENDERED_SELECTOR_TYPES.has(selector.selector_type) &&
        !(
          this.state.renderedHighlights.get(selector.id) ??
          this.deps.annotations.findHighlightsByContentId(selector.id)
        ).some((highlight) =>
          this.deps.browser.isHighlightVisiblyAnchored(highlight),
        ),
    );
  }

  private retryUnanchoredHighlightsWhileDomChanges(
    retryGeneration: number,
  ): void {
    const { browser } = this.deps;
    if (
      retryGeneration !== this.unanchoredHighlightRetryGeneration ||
      !browser.canObservePageChanges() ||
      browser.hasViewerIntegration() ||
      this.shouldSkipMemexPageAnchoring() ||
      this.getUnanchoredSelectorsForCurrentState().length === 0
    ) {
      return;
    }

    this.stopUnanchoredHighlightRetries?.();
    const stop = startUnanchoredHighlightRetries({
      browser,
      getSignal: () => this.signal,
      getUnanchoredSelectors: () =>
        this.getUnanchoredSelectorsForCurrentState(),
      isCurrent: () =>
        retryGeneration === this.unanchoredHighlightRetryGeneration,
      onStop: () => {
        if (this.stopUnanchoredHighlightRetries === stop) {
          this.stopUnanchoredHighlightRetries = null;
        }
      },
      renderHighlights: (selectors) => this.renderHighlights(selectors),
      reportRenderFailure: this.reportRenderFailure,
    });
    this.stopUnanchoredHighlightRetries = stop;
  }

  private renderHighlightsEffect(
    selectors: SelectorEntity[],
    options: RenderHighlightsOptions = {},
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { annotations } = this.deps;

      if (this.shouldSkipMemexPageAnchoring()) {
        return;
      }

      const renderableSelectors = options.allowTextChunkSelectors
        ? selectors
        : getAutoRenderableSelectors(selectors);
      const visibleSelectors =
        this.getVisibleSelectorsForCurrentMode(renderableSelectors);
      const inputs = createHighlightRenderInputs({
        emitEvent: (event) => this.deps.events.emitDetached(event),
        getHoverUsers: (selectorId) =>
          getAnnotationMentionUsersForSelector(this.globalState, selectorId),
        moveDrawingSelector: (updatedSelector) =>
          this.moveDrawingSelector(updatedSelector),
        resolveColor: (selector) => this.resolveSelectorColor(selector),
        selectors: visibleSelectors,
      });
      if (this.isOrdinaryExtensionPage()) {
        return yield* this.pageHighlights.update({
          inputs,
          replaceAll: options.reconcilePage === true,
          annotations,
          read: () => this.state.renderedHighlights,
          publish: (renderedHighlights) =>
            this.setState({ renderedHighlights }),
          signal: this.signal,
        });
      }
      const { renderedHighlights } = this.state;
      const nextRenderedHighlights = new Map(renderedHighlights);
      for (const selector of selectors) {
        const existingHighlights = this.getAllRenderedHighlightsForSelector(
          selector.id,
        );
        if (existingHighlights.length > 0) {
          annotations.removeHighlights(existingHighlights);
        }
        nextRenderedHighlights.delete(selector.id);
      }

      const { signal } = this;
      const newlyRenderedHighlights =
        yield* annotations.renderHighlights(inputs);
      if (signal.aborted) {
        for (const highlights of newlyRenderedHighlights.values()) {
          // oxlint-disable-next-line architecture/logic-signal -- Cleanup after abort: remove highlights rendered before the plugin stopped.
          annotations.removeHighlights(highlights);
        }
        return;
      }
      for (const [selectorId, highlights] of newlyRenderedHighlights) {
        nextRenderedHighlights.set(selectorId, highlights);
      }

      this.setState({
        renderedHighlights: nextRenderedHighlights,
      });
    });
  }

  renderHighlights(
    selectors: SelectorEntity[],
    options: RenderHighlightsOptions = {},
  ): Promise<void> {
    return Effect.runPromise(this.renderHighlightsEffect(selectors, options));
  }

  private isSelectorLinkedToCurrentUser(selector: SelectorEntity): boolean {
    const currentUserId = this.globalState.user?.id?.trim();
    if (!currentUserId) {
      return false;
    }

    if (selector.user_id?.trim() === currentUserId) {
      return true;
    }

    return this.findAnnotationsBySelectorId(selector.id).some(
      (annotation) => annotation.user_id?.trim() === currentUserId,
    );
  }

  private getAllRenderedHighlightsForSelector(
    selectorId: string,
  ): HighlightElement[] {
    const { renderedHighlights } = this.state;
    const { annotations } = this.deps;
    return [
      ...new Set([
        ...(renderedHighlights.get(selectorId) ?? []),
        ...annotations.findHighlightsByContentId(selectorId),
      ]),
    ];
  }

  async renderOneHighlight(selector: TextSelectorEntity) {
    await this.renderHighlights([selector]);
  }

  private moveDrawingSelector(
    updatedSelector: DrawingSelectorEntity,
  ): Promise<void> {
    return Effect.runPromise(
      saveMovedDrawingSelectorEffect({
        deps: this.deps,
        signal: this.signal,
        updatedSelector,
      }),
    );
  }

  addHighlight(
    selection: Selection | Range,
    shouldRender: boolean = true,
    color: number = 1,
    content?: JSONContent,
  ): Promise<TextSelectorEntity | null> {
    return Effect.runPromise(
      Effect.gen({ self: this }, function* () {
        const selector = yield* createPageHighlightSelector({
          annotations: this.deps.annotations,
          color,
          content,
          globalState: this.globalState,
          selection,
        });
        if (selector && shouldRender) {
          yield* this.renderHighlightsEffect([selector]);
        }
        return selector;
      }),
    );
  }

  removeHighlight(selectorId: string) {
    this.pageHighlights.remove(selectorId);
    const { renderedHighlights } = this.state;
    const { annotations } = this.deps;
    const highlights = this.getAllRenderedHighlightsForSelector(selectorId);

    if (highlights.length > 0) {
      annotations.removeHighlights(highlights);
    }

    const nextRenderedHighlights = new Map(renderedHighlights);
    nextRenderedHighlights.delete(selectorId);
    this.setState({
      renderedHighlights: nextRenderedHighlights,
    });
  }

  selectHighlight(selectorId: string, searchRoot?: ParentNode): Range | null {
    return selectRenderedHighlight({
      annotations: this.deps.annotations,
      browser: this.deps.browser,
      contentEntities: this.globalState.contentEntities,
      hasAnnotation: (id) => this.findAnnotationBySelectorId(id) !== null,
      removeHighlight: (id) => this.removeHighlight(id),
      renderedHighlights: this.state.renderedHighlights,
      resolveSelectorColor: (selector) => this.resolveSelectorColor(selector),
      searchRoot,
      selectorId,
    });
  }

  clearHighlightSelection(selectorId?: string): void {
    const { renderedHighlights } = this.state;
    const { annotations } = this.deps;
    for (const [highlightSelectorId, highlights] of renderedHighlights) {
      if (selectorId && highlightSelectorId !== selectorId) {
        continue;
      }
      annotations.setHighlightFocus(highlights, false);
    }
  }

  /** Shows and reports its own failures. A newer jump stops an older one. */
  async anchorAndScrollToSelector(contentId: string): Promise<void> {
    const { deps, signal } = this;
    if (signal.aborted) return;
    const isReaderJump = () =>
      deps.browser.hasViewerIntegration() || deps.hasReaderDocument();
    await Effect.runPromiseExit(
      jumpToHighlight({
        deps,
        contentId,
        signal,
        isOnCurrentPage: (selector) => this.isOnCurrentPage(selector),
        findPlaced: () => this.findPlacedHighlights(contentId),
        isPlacingHighlights: () => this.stopUnanchoredHighlightRetries !== null,
        isHiddenByFilter: (selector) =>
          this.getVisibleSelectorsForCurrentMode([selector]).length === 0,
        isReaderJump,
        isMemexPage: () => this.shouldSkipMemexPageAnchoring(),
        render: (selector) =>
          this.renderHighlightsEffect([selector], {
            allowTextChunkSelectors: true,
          }),
        scrollTo: (highlights) => this.scrollToHighlights(highlights),
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (isReaderJump()) this.reportRenderFailure(Cause.squash(cause));
            else if (!signal.aborted) reportJumpFailure(deps, cause);
          }),
        ),
      ),
      { signal: this.jumps.start() },
    );
  }

  isOnCurrentPage(selector: SelectorEntity): boolean {
    const { contentEntities, currentContentEntity } = this.globalState;
    return isSelectorOnCurrentPage({
      cache: contentEntities,
      currentContentEntityId: currentContentEntity,
      selector,
    });
  }

  private findPlacedHighlights(
    contentId: string,
  ): HighlightElement[] | undefined {
    const rendered = this.state.renderedHighlights.get(contentId);
    // A page that draws its text again drops the old highlight nodes.
    if (
      this.deps.browser.hasViewerIntegration()
        ? rendered?.length
        : rendered?.some((node) => node.isConnected)
    ) {
      return rendered;
    }
    if (!this.findAnnotationBySelectorId(contentId)) return undefined;
    const found = this.deps.annotations.findHighlightsByContentId(contentId);
    return found.length > 0 ? found : undefined;
  }

  findAnnotationBySelectorId(selectorId: string): AnnotationEntity | null {
    return this.findAnnotationsBySelectorId(selectorId)[0] ?? null;
  }

  findAnnotationsBySelectorId(selectorId: string): AnnotationEntity[] {
    return findAnnotationsBySelectorId(this.globalState, selectorId);
  }

  scrollToHighlights(highlights: HighlightElement[]): void {
    const firstHighlight = highlights[0];
    const contentId = firstHighlight.getAttribute("data-content-id");
    if (contentId) {
      this.selectHighlight(contentId);
    }

    const { annotations } = this.deps;
    annotations.scrollToHighlights(highlights);
  }

  resolveColor(colorId: number): string {
    return resolveHighlightColorValue(
      colorId,
      this.globalState.settings.settings?.highlightColors,
    );
  }

  resolveSelectorColor(selector: SelectorEntity): string {
    return resolveSelectorHighlightColorValue({
      selector,
      isLinkedToCurrentUser: () => this.isSelectorLinkedToCurrentUser(selector),
      highlightColors: this.globalState.settings.settings?.highlightColors,
      publicUserProfilesById: this.globalState.publicUserProfilesById,
    });
  }

  refreshHighlightColors() {
    const { annotations } = this.deps;
    const { renderedHighlights } = this.state;
    const selectorEntities = getSelectorEntitiesFromContentEntities(
      this.globalState.contentEntities,
    );

    for (const [selectorId, highlights] of renderedHighlights) {
      const selector = selectorEntities[selectorId];
      if (!selector || !("color" in selector)) {
        continue;
      }

      const colorValue = this.resolveSelectorColor(selector);
      this.pageHighlights.setColor(selectorId, colorValue);
      annotations.refreshHighlightColor(highlights, colorValue);
    }
  }
}
