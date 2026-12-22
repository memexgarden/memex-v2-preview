import { Effect } from "effect";
import { getAnnotationMentionUsersForSelector } from "./highlight-mention-users";
import { PageHighlights } from "./page-highlights";
import {
  isSelectorOnCurrentPage,
  findAnnotationsBySelectorId,
} from "./selector-context";
import type {
  HighlightAnchoringGlobalLogicPluginDependencies,
  HighlightAnchoringGlobalState,
} from "../ui/highlight-anchoring-types";
import { createHighlightRenderInputs } from "../ui/highlight-render-inputs";
import { createPageHighlightSelector } from "../ui/create-page-highlight-selector";
import { openSelectorPage } from "../ui/open-selector-page";
import { saveMovedDrawingSelector } from "../ui/save-moved-drawing-selector";
import { selectRenderedHighlight } from "../ui/select-rendered-highlight";
import { startUnanchoredHighlightRetries } from "../ui/unanchored-highlight-retry";
import {
  getAutoRenderableSelectors,
  getSelectorsForViewerDocument,
} from "../utils/renderable-selectors";
import type { HighlightElement } from "@/features/annotations/highlighter";
import type { JSONContent } from "@tiptap/core";
import type {
  AnnotationEntity,
  DrawingSelectorEntity,
  SelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import { getSelectorEntitiesFromContentEntities } from "@app/common/features/page-interactions/utils";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import { isMemexPage } from "@/utils/memex-url-utils";
import {
  resolveHighlightColorValue,
  resolveSelectorHighlightColorValue,
} from "@/features/annotation-colors/highlight-colors";

export interface HighlightAnchoringGlobalLogicPluginState {
  renderedHighlights: Map<string, HighlightElement[]>;
  showOnlyMyNotes?: boolean;
}

type RenderHighlightsOptions = {
  allowTextChunkSelectors?: boolean;
  reconcilePage?: boolean;
};

const DOM_RENDERED_SELECTOR_TYPES = new Set<SelectorEntity["selector_type"]>([
  "text_selector",
  "image",
  "drawing",
]);

export class HighlightAnchoringGlobalLogicPlugin extends LogicPlugin<
  HighlightAnchoringGlobalLogicPluginDependencies,
  HighlightAnchoringGlobalLogicPluginState
> {
  private readonly pageHighlights = new PageHighlights();
  private unanchoredHighlightRetryGeneration = 0;
  private stopUnanchoredHighlightRetries: (() => void) | null = null;

  private get globalState(): Readonly<HighlightAnchoringGlobalState> {
    return this.dependencies.getGlobalState();
  }

  private shouldSkipMemexPageAnchoring(): boolean {
    const { browser } = this.dependencies;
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

  constructor(
    private readonly dependencies: HighlightAnchoringGlobalLogicPluginDependencies,
  ) {
    super({
      deps: dependencies,
      initialState: {
        renderedHighlights: new Map(),
        showOnlyMyNotes: false,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.listen(this.dependencies.events, (e) => {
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
        this.anchorAndScrollToSelector(e.contentId);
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
      const { annotations } = this.dependencies;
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
    if (!this.dependencies.browser.hasViewerIntegration()) {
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
    this.dependencies.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "annotations:render-highlights",
        errorClass: "yellow",
      },
    });
    this.dependencies.events.emitDetached({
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
      !this.dependencies.buildFlags.isWebApp &&
      !this.dependencies.browser.hasViewerIntegration()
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
          this.dependencies.annotations.findHighlightsByContentId(selector.id)
        ).some((highlight) =>
          this.dependencies.browser.isHighlightVisiblyAnchored(highlight),
        ),
    );
  }

  private retryUnanchoredHighlightsWhileDomChanges(
    retryGeneration: number,
  ): void {
    const { browser } = this.dependencies;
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
      const { annotations } = this.dependencies;

      if (this.shouldSkipMemexPageAnchoring()) {
        return;
      }

      const renderableSelectors = options.allowTextChunkSelectors
        ? selectors
        : getAutoRenderableSelectors(selectors);
      const visibleSelectors =
        this.getVisibleSelectorsForCurrentMode(renderableSelectors);
      const inputs = createHighlightRenderInputs({
        emitEvent: (event) => this.dependencies.events.emitDetached(event),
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
    const { annotations } = this.dependencies;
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

  private async moveDrawingSelector(
    updatedSelector: DrawingSelectorEntity,
  ): Promise<void> {
    await saveMovedDrawingSelector({
      deps: this.dependencies,
      getSignal: () => this.signal,
      updatedSelector,
    });
  }

  async addHighlight(
    selection: Selection | Range,
    shouldRender: boolean = true,
    color: number = 1,
    content?: JSONContent,
  ): Promise<TextSelectorEntity | null> {
    const selector = await createPageHighlightSelector({
      annotations: this.dependencies.annotations,
      color,
      content,
      globalState: this.globalState,
      selection,
    });
    if (!selector) {
      return null;
    }

    if (shouldRender) {
      await this.renderHighlights([selector]);
    }

    return selector;
  }

  removeHighlight(selectorId: string) {
    this.pageHighlights.remove(selectorId);
    const { renderedHighlights } = this.state;
    const { annotations } = this.dependencies;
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

  async deleteHighlight(selectorId: string) {
    const annotation = this.findAnnotationBySelectorId(selectorId);
    if (!annotation) {
      return;
    }
    await this.dependencies.deleteAnnotation(annotation.id);
  }

  selectHighlight(selectorId: string, searchRoot?: ParentNode): Range | null {
    return selectRenderedHighlight({
      annotations: this.dependencies.annotations,
      browser: this.dependencies.browser,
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
    const { annotations } = this.dependencies;
    for (const [highlightSelectorId, highlights] of renderedHighlights) {
      if (selectorId && highlightSelectorId !== selectorId) {
        continue;
      }
      annotations.setHighlightFocus(highlights, false);
    }
  }

  async anchorAndScrollToSelector(contentId: string): Promise<void> {
    if (this.signal.aborted) return;
    const selector = this.globalState.contentEntities[contentId] as
      SelectorEntity | undefined;

    if (!selector || selector.type !== "selector") {
      this.deps.services.logger.error("Selector not found", { contentId });
      return;
    }

    const currentContentEntityId = this.globalState.currentContentEntity;
    if (
      !isSelectorOnCurrentPage({
        cache: this.globalState.contentEntities,
        currentContentEntityId,
        selector,
      })
    ) {
      if (this.dependencies.isExtensionContextInvalid()) {
        return;
      }

      await openSelectorPage({
        deps: this.dependencies,
        getContentEntities: () => this.globalState.contentEntities,
        selector,
        signal: this.signal,
      });
      return;
    }
    const { renderedHighlights } = this.state;
    let highlights = renderedHighlights?.get(contentId);

    if (!highlights || highlights.length === 0) {
      const annotation = this.findAnnotationBySelectorId(contentId);
      if (annotation) {
        highlights =
          this.dependencies.annotations.findHighlightsByContentId(contentId);
      }
    }

    if (!highlights || highlights.length === 0) {
      await this.renderHighlights([selector], {
        allowTextChunkSelectors: true,
      });
      highlights = this.state.renderedHighlights.get(contentId);
    }

    if (highlights && highlights.length > 0 && !this.signal.aborted) {
      this.scrollToHighlights(highlights);
    }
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

    const { annotations } = this.dependencies;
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
    const { annotations } = this.dependencies;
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
