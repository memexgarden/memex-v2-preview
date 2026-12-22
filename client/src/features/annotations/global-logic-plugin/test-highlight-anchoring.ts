import { Effect } from "effect";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type {
  ContentEntity,
  SelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import { createRuntimeConfig } from "@app/common/services/runtime-config";
import { setupLogicTest } from "@/features/core/tests/full-application";
import type { ExtUIEvent } from "@/ui-scripts/types";
import type { HighlightElement } from "../highlighter";
import { AnnotationHighlightingTestService } from "../services/annotation-highlighting-test-service";
import type { AnnotationBrowserServiceInterface } from "../services/types";
import { HighlightAnchoringGlobalLogicPlugin } from "./index";

export type Dependencies = ConstructorParameters<
  typeof HighlightAnchoringGlobalLogicPlugin
>[0];

export const PAGE: ContentEntity = {
  id: "page-1",
  type: "web",
  url: "https://example.com/article",
  external_id: "example.com/article",
} as ContentEntity;
export const OTHER_PAGE: ContentEntity = {
  id: "page-2",
  type: "web",
  url: "https://example.com/other#part",
  external_id: "example.com/other",
} as ContentEntity;

export function createTestSelector(
  id: string,
  overrides: Record<string, unknown> = {},
): SelectorEntity {
  return {
    id,
    type: "selector",
    selector_type: "text_selector",
    target_id: PAGE.id,
    external_id: PAGE.external_id,
    quote: `quote of ${id}`,
    color: 1,
    user_id: "me",
    created_at: 1,
    updated_at: 1,
    ...overrides,
  } as unknown as SelectorEntity;
}

/** Highlights text that `anchorable` lists, like a page that has this text. */
class FakePageAnnotations extends AnnotationHighlightingTestService {
  readonly anchorable = new Set<string>();
  readonly renderCalls: string[][] = [];
  /** The last input of each selector. */
  readonly inputs = new Map<
    string,
    Parameters<Dependencies["annotations"]["renderHighlights"]>[0][number]
  >();
  readonly focused = new Map<string, boolean>();
  renderError: Error | null = null;

  override renderHighlights: Dependencies["annotations"]["renderHighlights"] = (
    selectors,
  ) =>
    Effect.suspend(() => {
      this.renderCalls.push(selectors.map(({ id }) => id));
      for (const input of selectors) this.inputs.set(input.id, input);
      if (this.renderError) {
        return Effect.fail(this.renderError);
      }
      const rendered = new Map<string, HighlightElement[]>();
      for (const { id } of selectors) {
        if (!this.anchorable.has(id)) continue;
        const element = document.createElement("memex-highlight");
        element.setAttribute("data-content-id", id);
        document.body.append(element);
        rendered.set(id, [element]);
      }
      return Effect.succeed(rendered);
    });
  override createHighlightSelector: Dependencies["annotations"]["createHighlightSelector"] =
    async (selection, contentId, externalId, userId, color) =>
      selection.toString()
        ? (createTestSelector("new", {
            target_id: contentId,
            external_id: externalId,
            user_id: userId,
            color,
            quote: selection.toString(),
          }) as TextSelectorEntity)
        : null;
  override findHighlightsByContentId = (id: string): HighlightElement[] => [
    ...document.querySelectorAll<HighlightElement>(`[data-content-id="${id}"]`),
  ];
  override removeHighlights = (highlights: HighlightElement[]) => {
    for (const highlight of highlights) highlight.remove();
  };
  override setHighlightFocus = (
    highlights: HighlightElement[],
    focus: boolean,
  ) => {
    this.focused.set(highlights[0].getAttribute("data-content-id")!, focus);
  };
  override selectHighlight = (highlights: HighlightElement[]) => {
    this.setHighlightFocus(highlights, true);
    return {} as DOMRect;
  };
}

class FakeBrowser implements AnnotationBrowserServiceInterface {
  readonly openedUrls: string[] = [];
  viewerIntegration = false;
  private readonly observers = new Set<() => void>();

  getPageUrl = () => PAGE.url ?? null;
  hasViewerIntegration = () => this.viewerIntegration;
  canObservePageChanges = () => true;
  createPageMutationObserver = (onChange: () => void) => ({
    observe: () => void this.observers.add(onChange),
    disconnect: () => void this.observers.delete(onChange),
  });
  isHighlightVisiblyAnchored = (highlight: HighlightElement) =>
    highlight.isConnected;
  openInNewTab = (url: string) => void this.openedUrls.push(url);
  createLiveHighlightReferenceRange = () => document.createRange();

  get observerCount(): number {
    return this.observers.size;
  }
  changePage(): void {
    for (const onChange of this.observers) onChange();
  }
}

export async function setupHighlightAnchoring(
  params: {
    entities?: ContentEntity[];
    isWebApp?: boolean;
    viewerIntegration?: boolean;
    overrides?: Partial<Dependencies>;
  } = {},
) {
  const logger = new MemoryLoggerService();
  const annotations = new FakePageAnnotations();
  const browser = new FakeBrowser();
  browser.viewerIntegration = params.viewerIntegration ?? false;
  const events: Parameters<Dependencies["events"]["emitDetached"]>[0][] = [];
  const reports: unknown[] = [];
  const incoming = new EventEmitter<
    Extract<ExtUIEvent, { type: "annotationVisibilityModeChanged" }>
  >();
  const contentEntities = Object.fromEntries(
    [PAGE, ...(params.entities ?? [])].map((entity) => [entity.id, entity]),
  );
  const { logic } = await setupLogicTest(
    {},
    () =>
      new HighlightAnchoringGlobalLogicPlugin({
        services: { logger },
        getGlobalState: () => ({
          currentContentEntity: PAGE.id,
          contentEntities,
          referencesByContentEntityId: {},
          publicUserProfilesById: {},
          user: { id: "me" } as never,
          settings: {},
        }),
        annotations,
        browser,
        pageInteractions: {
          updateSelector: async () => undefined as never,
          openPageAndScrollToSelector: async () => undefined as never,
          getContentEntities: async () => [],
        },
        webExtension: {
          isCommandBridgeReady: () => true,
          sendCommandBridgeMessage: async () => ({ status: "success" }),
        } as Dependencies["webExtension"],
        errorHandling: {
          events: { emitDetached: (event: unknown) => reports.push(event) },
        } as unknown as Dependencies["errorHandling"],
        runtimeConfig: createRuntimeConfig({
          environment: { publicOrigin: "https://memex.example", mode: "test" },
        }),
        buildFlags: { isWebApp: params.isWebApp ?? false },
        events: {
          listen: (listener) => incoming.listen(listener),
          emitDetached: (event) => void events.push(event),
        },
        updateContentEntity: () => undefined,
        deleteAnnotation: async () => undefined,
        isExtensionContextInvalid: () => false,
        ...params.overrides,
      }),
  );
  return {
    logic,
    logger,
    annotations,
    browser,
    events,
    reports,
    incoming,
    contentEntities,
  };
}
