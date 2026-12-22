// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Effect } from "effect";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type {
  AnnotationEntity,
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { createRuntimeConfig } from "@app/common/services/runtime-config";
import { setupLogicTest } from "@/features/core/tests/full-application";
import type { ExtUIEvent } from "@/ui-scripts/types";
import type { HighlightElement } from "../highlighter";
import { AnnotationHighlightingTestService } from "../services/annotation-highlighting-test-service";
import type { AnnotationBrowserServiceInterface } from "../services/types";
import { HighlightAnchoringGlobalLogicPlugin } from "./index";

type Dependencies = ConstructorParameters<
  typeof HighlightAnchoringGlobalLogicPlugin
>[0];

const PAGE: ContentEntity = {
  id: "page-1",
  type: "web",
  url: "https://example.com/article",
  external_id: "example.com/article",
} as ContentEntity;
const OTHER_PAGE: ContentEntity = {
  id: "page-2",
  type: "web",
  url: "https://example.com/other#part",
  external_id: "example.com/other",
} as ContentEntity;

function selector(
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
  readonly focused = new Map<string, boolean>();
  renderError: Error | null = null;

  override renderHighlights: Dependencies["annotations"]["renderHighlights"] = (
    selectors,
  ) =>
    Effect.suspend(() => {
      this.renderCalls.push(selectors.map(({ id }) => id));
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

async function setup(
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

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("retries for text that appears later", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("anchors again only after the page changes, until each highlight is placed", async () => {
    const { logic, annotations, browser } = await setup({
      entities: [selector("one"), selector("two")],
    });
    annotations.anchorable.add("one");

    await logic.rerenderHighlightsForCurrentState();
    expect(annotations.renderCalls).toEqual([["one", "two"]]);
    expect(browser.observerCount).toBe(1);

    await vi.advanceTimersByTimeAsync(199);
    expect(annotations.renderCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(annotations.renderCalls.slice(1)).toEqual([["two"]]);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(annotations.renderCalls).toHaveLength(2);

    annotations.anchorable.add("two");
    browser.changePage();
    await vi.advanceTimersByTimeAsync(200);
    expect(annotations.renderCalls.slice(2)).toEqual([["two"]]);
    expect(logic.state.renderedHighlights.size).toBe(2);
    expect(browser.observerCount).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("slows down after 7 seconds and stops after 15 seconds", async () => {
    const { logic, annotations, browser } = await setup({
      entities: [selector("one")],
    });
    await logic.rerenderHighlightsForCurrentState();
    const changePageDuring = async (durationMs: number) => {
      const before = annotations.renderCalls.length;
      for (let elapsed = 0; elapsed < durationMs; elapsed += 100) {
        browser.changePage();
        await vi.advanceTimersByTimeAsync(100);
      }
      return annotations.renderCalls.length - before;
    };

    expect(await changePageDuring(7_000)).toBe(35);
    expect(await changePageDuring(8_000)).toBe(8);
    expect(browser.observerCount).toBe(0);
    expect(await changePageDuring(5_000)).toBe(0);
  });

  it("stops when the highlights are cleared and when the plugin closes", async () => {
    const { logic, annotations, browser } = await setup({
      entities: [selector("one")],
    });
    await logic.rerenderHighlightsForCurrentState();
    logic.clearRenderedHighlights();
    expect(browser.observerCount).toBe(0);

    await logic.rerenderHighlightsForCurrentState();
    expect(browser.observerCount).toBe(1);
    await logic.cleanup();
    expect(browser.observerCount).toBe(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(annotations.renderCalls).toHaveLength(2);
  });

  it("does not retry selectors that the page never shows as highlights", async () => {
    const { logic, browser } = await setup({
      entities: [selector("one", { selector_type: "youtube_timestamp" })],
    });
    await logic.rerenderHighlightsForCurrentState();
    expect(browser.observerCount).toBe(0);
  });

  it("does not retry in a viewer", async () => {
    const { logic, browser } = await setup({
      entities: [selector("one")],
      viewerIntegration: true,
    });
    await logic.rerenderHighlightsForCurrentState();
    expect(browser.observerCount).toBe(0);
  });

  it("reports a failed retry and tries again", async () => {
    const { logic, annotations, browser, events, reports } = await setup({
      entities: [selector("one")],
    });
    await logic.rerenderHighlightsForCurrentState();
    const error = new Error("anchoring failed");
    annotations.renderError = error;
    await vi.advanceTimersByTimeAsync(200);

    expect(reports).toEqual([
      expect.objectContaining({ type: "captureError", error }),
    ]);
    expect(events).toEqual([
      {
        type: "showError",
        errorCategory: "yellow",
        message: "Failed to display highlights.",
      },
    ]);

    annotations.renderError = null;
    annotations.anchorable.add("one");
    browser.changePage();
    await vi.advanceTimersByTimeAsync(200);
    expect(logic.state.renderedHighlights.has("one")).toBe(true);
  });
});

describe("selectors to render", () => {
  it("shows only the notes of the user in that mode", async () => {
    const note = {
      id: "note-1",
      type: "annotation",
      user_id: "me",
      created_at: 1,
      updated_at: 1,
      reference_content_ids: ["linked"],
    } as unknown as AnnotationEntity;
    const { annotations, incoming } = await setup({
      entities: [
        selector("mine"),
        selector("linked", { user_id: "other" }),
        selector("foreign", { user_id: "other" }),
        selector("chunk", { selector_type: "text_chunk" }),
        note,
      ],
    });

    incoming.emitDetached({
      type: "annotationVisibilityModeChanged",
      showOnlyMyNotes: true,
    });
    await vi.waitFor(() => expect(annotations.renderCalls).toHaveLength(1));
    incoming.emitDetached({
      type: "annotationVisibilityModeChanged",
      showOnlyMyNotes: false,
    });
    await vi.waitFor(() => expect(annotations.renderCalls).toHaveLength(2));

    expect(annotations.renderCalls[0]).toEqual(["mine", "linked"]);
    expect(new Set(annotations.renderCalls.flat())).toEqual(
      new Set(["mine", "linked", "foreign"]),
    );
  });

  it("renders the selectors of the open document in a viewer, exact PDF regions first", async () => {
    const { logic, annotations } = await setup({
      entities: [
        OTHER_PAGE,
        selector("text"),
        selector("other", {
          target_id: OTHER_PAGE.id,
          external_id: OTHER_PAGE.external_id,
        }),
        selector("region", {
          position: { selectors: [{ type: "TextRegionSelector" }] },
        }),
      ],
      viewerIntegration: true,
    });

    await logic.rerenderHighlightsForCurrentState();

    expect(annotations.renderCalls).toEqual([["region", "text"]]);
  });
});

describe("selecting a highlight", () => {
  it("moves the focus and removes the previous search result chunk", async () => {
    const { logic, annotations } = await setup({
      entities: [
        selector("note"),
        selector("chunk-1", { selector_type: "text_chunk" }),
        selector("chunk-2", { selector_type: "text_chunk" }),
      ],
    });
    for (const id of ["note", "chunk-1", "chunk-2"]) {
      annotations.anchorable.add(id);
      await logic.anchorAndScrollToSelector(id);
    }

    expect([...logic.state.renderedHighlights.keys()]).toEqual([
      "note",
      "chunk-2",
    ]);
    expect(annotations.focused.get("note")).toBe(false);
    expect(annotations.focused.get("chunk-2")).toBe(true);
    expect(logic.selectHighlight("missing")).toBeNull();
    expect(logic.selectHighlight("note")).toBeInstanceOf(Range);
    expect(annotations.focused.get("chunk-2")).toBe(false);
  });
});

describe("a selector on another page", () => {
  const otherText = selector("other-text", {
    target_id: OTHER_PAGE.id,
    external_id: OTHER_PAGE.external_id,
    quote: "a quote",
    prefix: "before",
    suffix: "after & more",
  });
  const otherImage = selector("other-image", {
    target_id: OTHER_PAGE.id,
    external_id: OTHER_PAGE.external_id,
    selector_type: "image",
  });
  const FRAGMENT_URL =
    "https://example.com/other#part:~:text=before-,a%20quote,-after%20%26%20more";

  it("asks the background to open the page in the extension", async () => {
    const opened: unknown[] = [];
    const error = new Error("tab failed");
    const { logic, logger, browser } = await setup({
      entities: [OTHER_PAGE, otherText],
      overrides: {
        pageInteractions: {
          updateSelector: async () => undefined as never,
          getContentEntities: async () => [],
          openPageAndScrollToSelector: async (params) => {
            opened.push(params);
            throw error;
          },
        },
      },
    });

    await logic.anchorAndScrollToSelector(otherText.id);

    expect(opened).toEqual([
      { contentId: OTHER_PAGE.id, selectorId: otherText.id },
    ]);
    expect(logger.entries).toEqual([
      expect.objectContaining({
        level: "error",
        message: "Failed to open page and scroll to selector",
      }),
    ]);
    expect(browser.openedUrls).toEqual([]);
  });

  it("does nothing when the extension context is not valid", async () => {
    const opened: unknown[] = [];
    const { logic } = await setup({
      entities: [OTHER_PAGE, otherText],
      overrides: {
        isExtensionContextInvalid: () => true,
        pageInteractions: {
          updateSelector: async () => undefined as never,
          getContentEntities: async () => [],
          openPageAndScrollToSelector: async (params) => {
            opened.push(params);
            return undefined as never;
          },
        },
      },
    });

    await logic.anchorAndScrollToSelector(otherText.id);

    expect(opened).toEqual([]);
  });

  it("sends the command to the extension from the web app", async () => {
    const commands: unknown[] = [];
    const { logic, browser, reports } = await setup({
      entities: [OTHER_PAGE, otherText],
      isWebApp: true,
      overrides: {
        webExtension: {
          isCommandBridgeReady: () => true,
          sendCommandBridgeMessage: async (command) => {
            commands.push(command);
            return { status: "success" } as never;
          },
        },
      },
    });

    await logic.anchorAndScrollToSelector(otherText.id);

    expect(commands).toEqual([
      {
        type: "OPEN_PAGE_AND_SCROLL_TO_SELECTOR",
        contentId: OTHER_PAGE.id,
        selectorId: otherText.id,
      },
    ]);
    expect(reports).toEqual([]);
    expect(browser.openedUrls).toEqual([]);
  });

  it("opens a text fragment when the extension fails, and reports the error", async () => {
    const { logic, browser, events, reports } = await setup({
      entities: [OTHER_PAGE, otherText, otherImage],
      isWebApp: true,
      overrides: {
        webExtension: {
          isCommandBridgeReady: () => true,
          sendCommandBridgeMessage: async () =>
            ({ status: "error", message: "No tab" }) as never,
        },
      },
    });

    await logic.anchorAndScrollToSelector(otherText.id);
    await vi.waitFor(() => expect(browser.openedUrls).toEqual([FRAGMENT_URL]));
    expect(reports).toEqual([
      expect.objectContaining({
        error: new Error("No tab"),
        options: {
          context: "annotations:open-page-and-scroll-to-selector",
          errorClass: "yellow",
        },
      }),
    ]);
    expect(events).toEqual([]);

    await logic.anchorAndScrollToSelector(otherImage.id);
    await vi.waitFor(() =>
      expect(events).toEqual([
        { type: "showError", errorCategory: "red", message: "No tab" },
      ]),
    );
    expect(browser.openedUrls).toHaveLength(1);
  });

  it("opens a text fragment without the extension and loads a page that is not cached", async () => {
    const requests: unknown[] = [];
    const { logic, browser } = await setup({
      entities: [otherText, otherImage],
      isWebApp: true,
      overrides: {
        webExtension: {
          isCommandBridgeReady: () => false,
          sendCommandBridgeMessage: () => {
            throw new Error("The bridge is not ready");
          },
        },
        pageInteractions: {
          updateSelector: async () => undefined as never,
          openPageAndScrollToSelector: async () => undefined as never,
          getContentEntities: async (params) => {
            requests.push(params);
            return [{ ...OTHER_PAGE, url: "https://example.com/plain" }];
          },
        },
      },
    });

    await logic.anchorAndScrollToSelector(otherText.id);
    await logic.anchorAndScrollToSelector(otherImage.id);

    expect(requests).toEqual([{ contentIds: [OTHER_PAGE.id] }]);
    expect(browser.openedUrls).toEqual([
      "https://example.com/plain#:~:text=before-,a%20quote,-after%20%26%20more",
    ]);
  });
});
